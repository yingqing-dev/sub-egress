import { homedir } from "node:os";
import { join, dirname, resolve } from "node:path";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  lstatSync,
  chmodSync,
} from "node:fs";
import { Failure } from "./commands";
export const base = join(homedir(), ".config", "sub-egress");
export function regular(path: string) {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}
export function ensureDir(dir: string) {
  const parent = dirname(dir);
  if (parent !== dir && !existsSync(parent)) ensureDir(parent);
  if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
  if (!lstatSync(dir).isDirectory())
    throw new Failure(5, "UNSAFE_PATH", "目录包含链接或类型错误");
}
export function save(path: string, content: string | Uint8Array, mode = 0o600) {
  const dir = dirname(resolve(path));
  ensureDir(dir);
  if (existsSync(path) && !regular(path))
    throw new Failure(5, "UNSAFE_PATH", "目标文件类型错误");
  const tmp = join(dir, ".sub-egress-" + crypto.randomUUID());
  writeFileSync(tmp, content, { mode, flag: "wx" });
  renameSync(tmp, path);
}
export function read<T>(path: string): T {
  if (!regular(path))
    throw new Failure(5, "FILE_ERROR", "本地文件缺失或类型错误");
  return JSON.parse(readFileSync(path, "utf8"));
}
export function privateDirectory(dir: string) {
  ensureDir(dir);
  if (process.platform === "win32") {
    const user = Bun.spawnSync(["whoami.exe", "/user", "/fo", "csv", "/nh"])
      .stdout.toString()
      .match(/S-1-[0-9-]+/)?.[0];
    if (
      !user ||
      Bun.spawnSync([
        "icacls.exe",
        dir,
        "/inheritance:r",
        "/grant:r",
        "*" + user + ":(OI)(CI)F",
      ]).exitCode !== 0
    )
      throw new Failure(5, "PERMISSIONS", "无法限制凭据目录权限");
  } else chmodSync(dir, 0o700);
}
