import { commands, commandNames as names } from "@egress/contracts";
export { commands, names };
import root from "../../../package.json";
export const version = root.version;
export type Edition = "cli" | "full";
export class Failure extends Error {
  constructor(
    public exit: number,
    public code: string,
    message: string,
    public data?: unknown,
  ) {
    super(message);
  }
}
export function usage(message: string): never {
  throw new Failure(2, "USAGE", message);
}
export function help(prefix = "") {
  const entries = names.filter(
    (n) => !prefix || n === prefix || n.startsWith(prefix + " "),
  );
  if (!entries.length) usage("未知命令，运行 sub-egress --help");
  return [
    "sub-egress " + version + "  ·  使用 help <命令> 查看帮助",
    "全局 --human  |  实例 --profile NAME  |  列表 --limit N --offset N",
    ...entries.map((n) =>
      [n, commands[n].args, "  " + commands[n].summary].join(" "),
    ),
  ].join("\n");
}
export function parse(args: string[]) {
  const words: string[] = [];
  const options: Record<string, string> = Object.create(null);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith("-")) {
      words.push(arg);
      continue;
    }
    if (!arg.startsWith("--")) usage("未知参数");
    const key = arg.slice(2);
    if (key in options && key !== "target") usage("重复参数");
    if (["human", "token-stdin", "no-open", "all", "force"].includes(key))
      options[key] = "1";
    else {
      const v = args[++i];
      if (!v || v.startsWith("-")) usage("缺少参数值");
      options[key] =
        key === "target" && key in options ? options[key] + "," + v : v;
    }
  }
  const name =
    names.find((n) => n === words.slice(0, 2).join(" ")) ??
    names.find((n) => n === words[0]);
  if (!name) usage("未知命令，运行 sub-egress help");
  const { args: syntax, policy } = commands[name];
  const values = words.slice(name.split(" ").length);
  const allowed = [
    "human",
    ...Array.from(syntax.matchAll(/--([a-z-]+)/g), (m) => m[1]),
  ];
  if (policy !== "offline") allowed.push("profile");
  if (
    (name.endsWith(" list") && name !== "regions list") ||
    name === "subscription inspect"
  )
    allowed.push("limit", "offset");
  if (
    Object.keys(options).some((k) => !allowed.includes(k)) ||
    values.length !==
      (name === "sources set-mode" || name === "sources set-code"
        ? 2
        : Number(/^[A-Z]/.test(syntax)))
  )
    usage(help(name));
  return { name, options, mode: values[1], value: values[0] ?? "" };
}
export function integer(
  value: string | undefined,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
) {
  if (
    !value ||
    !/^\d+$/.test(value) ||
    Number(value) < min ||
    Number(value) > max
  )
    usage("数值参数无效");
  return Number(value);
}
