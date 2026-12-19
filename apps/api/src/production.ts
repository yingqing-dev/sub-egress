import { serveStatic } from "hono/bun";
import { resolve } from "node:path";
import { Hono } from "hono";
import { openPostgres, users } from "@egress/database";
import { createApp } from "./api";
import { scheduler } from "./resources";

const env = process.env;
const origin = new URL(env.PUBLIC_ORIGIN!);
if (
  origin.protocol !== "https:" ||
  origin.origin !== env.PUBLIC_ORIGIN ||
  !env.DATABASE_URL
)
  throw Error("Invalid production configuration");
const { client, db } = await openPostgres({
  url: env.DATABASE_URL,
  connection: { timezone: "UTC" },
  connectionTimeout: 7,
});
if (!(await db.select({ id: users.id }).from(users).limit(1)).length)
  throw Error("Database migration required");
const app = new Hono();
app.route(
  "/",
  createApp(db, undefined, {
    origin: origin.origin,
    issuer: env.OIDC_ISSUER,
    clientId: env.OIDC_CLIENT_ID,
    secret: env.OIDC_CLIENT_SECRET,
    githubId: env.GITHUB_CLIENT_ID,
    githubSecret: env.GITHUB_CLIENT_SECRET,
  }),
);
app.all("/api/*", (context) => context.notFound());
app.all("/c/*", (context) => context.notFound());
const frontend = resolve(import.meta.dir, "../../web/dist");
app.use("/assets/*", serveStatic({ root: frontend }));
app.get("*", serveStatic({ root: frontend, path: "index.html" }));
const stop = env.PREVIEW === "1" ? () => {} : scheduler(db);
const server = Bun.serve({
  port: 8000,
  hostname: "0.0.0.0",
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== "/health") {
      const source = request.headers.get("origin");
      if (
        request.headers.get("host") !== origin.host ||
        (source &&
          source !== origin.origin &&
          !["GET", "HEAD"].includes(request.method)) ||
        (!["GET", "HEAD"].includes(request.method) &&
          !source &&
          !request.headers.has("authorization"))
      )
        return new Response("Forbidden", { status: 403 });
    }
    url.protocol = "https:";
    return app.fetch(new Request(url, request));
  },
});
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => {
    stop();
    void server.stop().then(() => client.close());
  });
