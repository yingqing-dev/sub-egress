import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { readFileSync } from "node:fs";
import { openLocal, seed } from "@egress/database";
import { createApp } from "./api";
import { scheduler } from "./resources";
type LocalAuth = {
  oidcIssuer?: string;
  oidcClientId?: string;
  oidcSecret?: string;
  githubId?: string;
  githubSecret?: string;
};
function localAuth(): LocalAuth {
  try {
    return JSON.parse(
      readFileSync(
        new URL("../../../.git/local-dev/oauth.json", import.meta.url),
        "utf8",
      ),
    ) as LocalAuth;
  } catch {
    return {};
  }
}
const auth = localAuth();
const { db, close } = await openLocal(false, process.env.SUB_EGRESS_DEV_SCHEMA);
await seed(db);
const app = new Hono();
app.use("*", async (c, next) => {
  const origin = c.req.header("origin");
  if (
    c.req.header("host") !== "127.0.0.1:8100" ||
    (origin && origin !== "http://127.0.0.1:8100") ||
    (!["GET", "HEAD"].includes(c.req.method) && !origin)
  )
    return c.text("Forbidden", 403);
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  await next();
});
const stop = scheduler(db);
app.route(
  "/",
  createApp(db, process.env.LOCAL_LOGIN === "required" ? undefined : 1, {
    origin: "http://127.0.0.1:8100",
    issuer: process.env.LOCAL_OIDC_ISSUER ?? auth.oidcIssuer,
    clientId: process.env.LOCAL_OIDC_ID ?? auth.oidcClientId,
    secret: process.env.LOCAL_OIDC_SECRET ?? auth.oidcSecret,
    githubId: process.env.LOCAL_GITHUB_ID ?? auth.githubId,
    githubSecret: process.env.LOCAL_GITHUB_SECRET ?? auth.githubSecret,
  }),
);
app.all("/api/*", (c) => c.notFound());
app.all("/c/*", (c) => c.notFound());
app.use("/assets/*", serveStatic({ root: "apps/web/dist" }));
app.get("*", serveStatic({ path: "apps/web/dist/index.html" }));
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 8100 });
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => {
    stop();
    server.close(() => void close());
  });
