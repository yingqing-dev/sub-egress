import { serveStatic } from "hono/bun";
import { resolve } from "node:path";
import { Hono } from "hono";
import { openStorage, storageConfig } from "./storage";
import { createApp } from "./api";
import { iconRoutes } from "./icons";
import { scheduler } from "./resources";
import { sharing } from "./sharing";

import { validSyncProxy } from "./network";
const env = process.env;
if (env.SUBSCRIPTION_SYNC_PROXY && !validSyncProxy(env.SUBSCRIPTION_SYNC_PROXY))
  console.warn("SUBSCRIPTION_SYNC_PROXY 配置无效，订阅同步仅可直连");
process.umask(0o077);
const config = storageConfig(env);
const origin = new URL(config.origin);
const { db, setup, close } = await openStorage(config);
const share =
  config.provider === "sqlite" ? sharing(db, config.directory) : undefined;
let stop: ReturnType<typeof scheduler> | undefined;
function ready() {
  share?.start();
  if (env.PREVIEW !== "1" && !stop) stop = scheduler(db);
}
const app = new Hono();
app.route(
  "/",
  createApp(db, undefined, {
    origin: origin.origin,
    sessionName:
      config.provider === "sqlite"
        ? `egress_local_${origin.port || 80}`
        : "egress",
    sharing: share,
    setup: setup && {
      pending: setup.pending,
      accepts: setup.accepts,
      create: setup.create,
      ready,
    },
    issuer: env.OIDC_ISSUER,
    clientId: env.OIDC_CLIENT_ID,
    secret: env.OIDC_CLIENT_SECRET,
    githubId: env.GITHUB_CLIENT_ID,
    githubSecret: env.GITHUB_CLIENT_SECRET,
  }),
);
app.all("/api/*", (context) => context.notFound());
app.all("/c/*", (context) => context.notFound());
// Cross-compiled bundles mount --asset at the bundle root. Native AOT preserves module paths.
const frontend = resolve(
  import.meta.dir,
  import.meta.dir === "/$bunfs/root" ? "dist" : "../../web/dist",
);
app.route("/", iconRoutes());
app.use("/assets/*", serveStatic({ root: frontend }));
app.get("*", serveStatic({ root: frontend, path: "index.html" }));
const server = Bun.serve({
  port: config.port,
  hostname:
    config.docker || config.provider === "postgres" ? "0.0.0.0" : "127.0.0.1",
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
    url.protocol = origin.protocol;
    return app.fetch(new Request(url, request));
  },
});
if (!setup) ready();
if (config.provider === "sqlite") {
  console.info(`管理地址：${origin.origin}`);
  if (setup)
    console.info(`首次设置：配对码有效期 15 分钟，保存在 ${setup.codeFile}`);
  if (
    !config.docker &&
    process.platform === "darwin" &&
    !process.argv.includes("--no-open")
  ) {
    const target = setup
      ? `${origin.origin}/setup#${setup.code}`
      : origin.origin;
    Bun.spawn(["/usr/bin/open", target], { stderr: "ignore" }).unref();
  }
}
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => {
    void Promise.all([server.stop(), stop?.(), share?.stop()]).then(close);
  });
