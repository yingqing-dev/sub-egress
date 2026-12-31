import { serveStatic } from "hono/bun";
import { Hono } from "hono";
import { readFileSync } from "node:fs";
import { seed } from "@egress/database";
import { openLocal } from "@egress/database/local";
import { createApp } from "./api";
import { iconRoutes } from "./icons";
import { scheduler } from "./resources";
import { openStorage, storageConfig } from "./storage";
import { resolve } from "node:path";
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
const ui = process.argv.includes("--ui");
const auth: LocalAuth = ui ? {} : localAuth();
const host = ui ? "127.0.0.1:5173" : "127.0.0.1:8100";
const { db, close } = ui
  ? await openStorage(
      storageConfig({
        DATA_DIR: resolve(import.meta.dir, "../../../data/dev-ui"),
      }),
    )
  : await openLocal(false, process.env.SUB_EGRESS_DEV_SCHEMA);
await seed(db);
const app = new Hono();
app.use("*", async (c, next) => {
  const origin = c.req.header("origin");
  if (
    c.req.header("host") !== "127.0.0.1:8100" ||
    (origin && origin !== `http://${host}`) ||
    (!["GET", "HEAD"].includes(c.req.method) &&
      !origin &&
      !c.req.header("authorization"))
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
    origin: `http://${host}`,
    sessionName: ui ? "egress_ui" : "egress_dev",
    issuer: process.env.LOCAL_OIDC_ISSUER ?? auth.oidcIssuer,
    clientId: process.env.LOCAL_OIDC_ID ?? auth.oidcClientId,
    secret: process.env.LOCAL_OIDC_SECRET ?? auth.oidcSecret,
    githubId: process.env.LOCAL_GITHUB_ID ?? auth.githubId,
    githubSecret: process.env.LOCAL_GITHUB_SECRET ?? auth.githubSecret,
  }),
);
app.all("/api/*", (c) => c.notFound());
app.all("/c/*", (c) => c.notFound());
app.route("/", iconRoutes());
app.use("/assets/*", serveStatic({ root: "apps/web/dist" }));
app.get("*", serveStatic({ path: "apps/web/dist/index.html" }));
const server = Bun.serve({
  fetch: app.fetch,
  hostname: "127.0.0.1",
  port: 8100,
});
const vite = ui
  ? await (
      await import("vite")
    ).createServer({
      root: "apps/web",
      server: {
        host: "127.0.0.1",
        port: 5173,
        strictPort: true,
        cors: false,
        fs: {
          allow: [
            resolve("apps/web"),
            resolve("packages/contracts"),
            resolve("packages/ui"),
            resolve("node_modules"),
          ],
        },
        proxy: {
          "^/(api/|c/|health$)": {
            target: "http://127.0.0.1:8100",
            changeOrigin: true,
          },
        },
      },
    })
  : undefined;
await vite?.listen();
console.info(`开发工作台：http://${host}`);
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => {
    void Promise.all([stop(), server.stop(), vite?.close()]).then(close);
  });
