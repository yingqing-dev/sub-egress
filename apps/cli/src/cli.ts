import {
  commands,
  Failure,
  help,
  parse,
  version,
  type Edition,
} from "./commands";
import { skill } from "./skill";
import { online } from "./actions";
import { update } from "./update";

export async function runCli(args: string[], edition: Edition) {
  if (process.platform !== "win32") process.umask(0o077);
  const human = args.includes("--human");
  const output = (object: object) => {
    const json = JSON.stringify(
      {
        schemaVersion: 1,
        warnings: [],
        nextCommand: null,
        ...object,
      },
      (_, v) =>
        typeof v === "string"
          ? v
              .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
              .replace(
                /(?:https?|socks5):\/\/[^/\s?#]+[/?#][^\s]+/gi,
                (url) => {
                  try {
                    return new URL(url).origin + "/…";
                  } catch {
                    return "[URL]";
                  }
                },
              )
              .replace(/se_[a-f0-9]{48}/gi, "[redacted]")
          : v,
      human ? 2 : undefined,
    );
    console.log(json);
  };
  try {
    if (
      !args.length ||
      args[0] === "help" ||
      args.includes("--help") ||
      args.includes("-h")
    ) {
      console.log(
        help(
          args.filter((a) => !["help", "--help", "-h"].includes(a)).join(" "),
        ),
      );
      return;
    }
    if (args[0] === "--version") args[0] = "version";
    if (args[0] === "--no-open") args.unshift("serve");
    const input = parse(args);
    const { name, options } = input;
    let data: unknown;
    if (name === "version")
      data = {
        version,
        edition,
        platform: process.platform,
        arch: process.arch,
        skillVersion: version,
      };
    else if (name === "serve" && edition === "full")
      throw new Failure(2, "USAGE", "使用 sub-egress serve [--no-open]");
    else if (name === "serve")
      throw new Failure(
        6,
        "SERVER_NOT_INCLUDED",
        "请运行 sub-egress update --edition full",
      );
    else if (name.startsWith("skill ")) {
      data = skill(name, options.dir);
      if (typeof data === "string") {
        console.log(data);
        return;
      }
    } else if (name === "update" || name === "update check")
      data = await update(
        edition,
        options.edition,
        name === "update check",
        options.from,
      );
    else if (commands[name].policy !== "offline") data = await online(input);
    output({ ok: true, code: "OK", data });
  } catch (error) {
    const e =
      error instanceof Failure
        ? error
        : new Failure(5, "LOCAL_ERROR", "操作失败，请检查本地权限和文件格式");
    const preview =
      e.exit === 10
        ? (e.data as { nextCommand: string; warnings: string[] })
        : null;
    output({
      ok: false,
      code: e.code,
      message: e.message,
      data: e.data ?? null,
      ...(preview
        ? { nextCommand: preview.nextCommand, warnings: preview.warnings }
        : {}),
    });
    process.exitCode = e.exit;
  }
}
