import { networkInterfaces } from "node:os";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ip from "ipaddr.js";
import { z } from "zod";
import type { DB } from "@egress/database";
import { subscriptions } from "./api";
import { iconRoutes } from "./icons";

const schema = z.object({
  host: z.string(),
  port: z.number().int().min(1024).max(65535),
  external: z.string().max(255).default(""),
});
type Settings = z.infer<typeof schema>;
function addresses() {
  return [
    ...new Set(
      Object.values(networkInterfaces()).flatMap((entries) =>
        (entries ?? [])
          .filter(
            (entry) =>
              entry.family === "IPv4" &&
              ["loopback", "private", "carrierGradeNat"].includes(
                ip.parse(entry.address).range(),
              ),
          )
          .map((entry) => entry.address),
      ),
    ),
  ];
}
export function sharing(db: DB, directory: string) {
  const file = join(directory, "sharing.json");
  let current:
    | { server: Bun.Server<undefined>; settings: Settings; origin: string }
    | undefined;
  let failure = "";
  function configure(input: unknown, persist = true) {
    const settings = input === null ? null : schema.parse(input);
    let next: typeof current;
    if (settings) {
      const { host, port, external } = settings;
      if (!addresses().includes(host)) throw Error("请选择有效的本机地址");
      if (
        external &&
        (!URL.canParse(external) ||
          !external.startsWith("https://") ||
          new URL(external).origin !== external)
      )
        throw Error("外部地址必须是 HTTPS 源站");
      const origin = external || `http://${host}:${port}`;
      const app = subscriptions(db, origin);
      app.route("/", iconRoutes());
      const fetch = (request: Request) => app.fetch(request);
      const reuse =
        current?.settings.host === host && current.settings.port === port;
      const server = reuse
        ? current!.server
        : Bun.serve({ hostname: host, port, fetch });
      next = { settings, origin, server };
    }
    try {
      if (persist) {
        writeFileSync(file + ".new", JSON.stringify(settings), { mode: 0o600 });
        renameSync(file + ".new", file);
      }
    } catch (error) {
      if (next && next.server !== current?.server) void next.server.stop(true);
      throw error;
    }
    if (current && current.server !== next?.server)
      void current.server.stop(true);
    if (
      current &&
      next &&
      current.server === next.server &&
      current.origin !== next.origin
    ) {
      const app = subscriptions(db, next.origin);
      next.server.reload({ fetch: (request) => app.fetch(request) });
    }
    current = next;
    failure = "";
  }
  return {
    start() {
      if (!existsSync(file)) return;
      try {
        configure(JSON.parse(readFileSync(file, "utf8")), false);
      } catch {
        failure = "分享未启动，请检查网卡地址和端口后重新开启。";
      }
    },
    configure,
    status: () => ({
      addresses: addresses(),
      settings: current?.settings,
      origin: current?.origin,
      failure,
    }),
    origin: () => current?.origin,
    stop: () => current?.server.stop(),
  };
}
