import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";

const files = new Set([
  "main.png",
  "premium.png",
  "terminal.png",
  "global.png",
  "relay.png",
  "ai.png",
  "company.png",
]);

function iconPath(name: string) {
  const roots = [
    resolve(import.meta.dir, "../../web/public/icons"),
    resolve(import.meta.dir, "../../web/dist/icons"),
    resolve(import.meta.dir, "../../../dist/icons"),
    resolve(import.meta.dir, "dist/icons"),
    resolve(import.meta.dir, "icons"),
  ];
  return roots.map((root) => resolve(root, name)).find((path) => existsSync(path));
}

// Clash 拉取策略组图标时不带登录态。Clash clients fetch group icons without credentials.
export function iconRoutes() {
  const app = new Hono();
  app.get("/icons/:name", async (c) => {
    const name = c.req.param("name");
    if (!files.has(name)) return c.notFound();
    const path = iconPath(name);
    if (!path) return c.notFound();
    const body = await Bun.file(path).arrayBuffer();
    return c.body(body, 200, {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400",
    });
  });
  return app;
}
