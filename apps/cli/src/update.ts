import windowsInstall from "../../../scripts/install.ps1" with { type: "text" };
import { releaseBase } from "@egress/contracts";
import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import {
  readdirSync,
  readlinkSync,
  renameSync,
  linkSync,
  realpathSync,
  existsSync,
  unlinkSync,
  rmdirSync,
} from "node:fs";
import { Failure, usage, version, type Edition } from "./commands";
import { save, regular, privateDirectory, base, read } from "./files";
import { skill } from "./skill";

type Release = {
  version: string;
  edition: Edition;
  platform: string;
  arch: string;
  asset: string;
  sha256: string;
};
async function download(url: string) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (response.ok) return response;
  } catch {}
  throw new Failure(
    5,
    "DOWNLOAD_FAILED",
    "无法取得对应平台的发布文件，请检查发布页和网络",
  );
}
function validBinary(path: string, release: Release) {
  const result = Bun.spawnSync([path, "version"], { timeout: 10000 });
  if (result.exitCode !== 0) return false;
  try {
    const { data } = JSON.parse(result.stdout.toString());
    return (
      data.version === release.version &&
      data.edition === release.edition &&
      data.platform === release.platform &&
      data.arch === release.arch
    );
  } catch {
    return false;
  }
}
export function replaceBinary(
  path: string,
  bytes: Uint8Array,
  release: Release,
  skillDir?: string,
) {
  if (createHash("sha256").update(bytes).digest("hex") !== release.sha256)
    throw new Failure(5, "CHECKSUM", "下载校验失败");
  const stage = join(
    dirname(path),
    "." + basename(path) + "-" + crypto.randomUUID(),
  );
  const backup = path + ".previous";
  if (existsSync(backup) && !regular(backup))
    throw new Failure(5, "UNSAFE_PATH", "备份文件路径冲突");
  save(stage, bytes, 0o755);
  try {
    if (!validBinary(stage, release))
      throw new Failure(5, "WRONG_BUILD", "版本或平台验证失败");
    const tempBackup = stage + ".old";
    linkSync(path, tempBackup);
    renameSync(tempBackup, backup);
    renameSync(stage, path);
    try {
      if (!validBinary(path, release)) throw Error();
      if (
        skillDir &&
        Bun.spawnSync([path, "skill", "install", "--dir", skillDir])
          .exitCode !== 0
      )
        throw Error();
    } catch {
      renameSync(backup, path);
      throw new Failure(5, "ROLLED_BACK", "更新验证失败，已恢复旧程序");
    }
    return {
      version: release.version,
      edition: release.edition,
      backup,
      skillSynced: !!skillDir,
    };
  } finally {
    if (regular(stage)) unlinkSync(stage);
  }
}
function inUse(path: string) {
  if (process.platform === "linux") {
    return readdirSync("/proc").some((pid) => {
      if (!/^\d+$/.test(pid) || Number(pid) === process.pid) return false;
      try {
        return readlinkSync("/proc/" + pid + "/exe") === path;
      } catch {
        return false;
      } // The process may have exited while enumerating.
    });
  }
  // macOS may expose the same executable through both /var and /private/var.
  const open = Bun.spawnSync(["/usr/sbin/lsof", "-t", path]);
  if (open.exitCode !== 0)
    throw new Failure(5, "PROCESS_CHECK", "无法确认本机服务状态");
  return open.stdout
    .toString()
    .trim()
    .split(/\s+/)
    .some((pid) => Number(pid) !== process.pid);
}

export async function update(
  current: Edition,
  requested: string | undefined,
  check: boolean,
  from?: string,
) {
  const edition = requested ?? current;
  if (edition !== "cli" && edition !== "full") usage("请选择 cli 或 full");
  const { platform, arch } = process;
  const asset =
    "sub-egress-" +
    edition +
    "-" +
    platform +
    "-" +
    arch +
    (platform === "win32" ? ".exe" : "");
  if (platform === "win32" && edition === "full")
    throw new Failure(6, "UNSUPPORTED", "Windows 当前仅提供 cli 发行包");
  const release = from
    ? read<Release>(join(from, asset + ".json"))
    : ((await (
        await download(releaseBase + "/latest/download/" + asset + ".json")
      ).json()) as Release);
  if (
    release.asset !== asset ||
    release.platform !== platform ||
    release.arch !== arch ||
    release.edition !== edition ||
    !/^\d+\.\d+\.\d+$/.test(release.version) ||
    !/^[a-f0-9]{64}$/.test(release.sha256)
  )
    throw new Failure(5, "MANIFEST", "版本清单无效");
  const newer = Bun.semver.order(release.version, version);
  const available = newer > 0 || (newer === 0 && current !== edition);
  const info = {
    current,
    version,
    edition,
    latest: release.version,
    available,
  };
  if (check || !available) return info;
  const path = realpathSync(process.execPath);
  if (
    /^(bun|bunx|node)(\.exe)?$/.test(basename(path)) ||
    !(platform === "win32"
      ? Bun.main.startsWith("B:/~BUN/root/")
      : import.meta.path.includes("$bunfs"))
  )
    throw new Failure(6, "BINARY_ONLY", "请使用独立可执行文件更新");

  if (current === "full" && edition === "cli") {
    if (inUse(path))
      throw new Failure(
        7,
        "SERVICE_ACTIVE",
        "请核对并停止本路径的服务，或另选目录安装 CLI",
      );
    process.stderr.write("切换后本路径仅提供 CLI，请核对服务启动路径。\n");
  }
  const status = skill("skill status");
  if (
    typeof status === "string" ||
    !("conflicts" in status) ||
    status.conflicts.length
  )
    throw new Failure(7, "SKILL_CONFLICT", "请先处理本地 Skill 修改");
  const bytes = new Uint8Array(
    await (
      from
        ? Bun.file(join(from, asset))
        : await download(
            releaseBase + "/download/v" + release.version + "/" + asset,
          )
    ).arrayBuffer(),
  );
  if (platform === "win32") {
    if (basename(path).toLowerCase() !== "sub-egress.exe")
      throw new Failure(
        6,
        "EXTERNAL_INSTALL",
        "请使用 install.ps1 安装到 sub-egress.exe",
      );
    const dir = join(base, "updates", crypto.randomUUID());
    privateDirectory(dir);
    const staged = [
      join(dir, asset),
      join(dir, asset + ".json"),
      join(dir, "install.ps1"),
    ] as const;
    try {
      save(staged[0], bytes);
      save(staged[1], JSON.stringify(release));
      const script = staged[2];
      save(script, windowsInstall);
      // Keep the helper alive until Windows has verified and installed the replacement.
      const child = Bun.spawnSync(
        [
          "powershell.exe",
          "-NoProfile",
          "-NonInteractive",
          "-File",
          script,
          "-Directory",
          dirname(path),
          "-From",
          dir,
          ...(status.installed ? [] : ["-SkipSkill"]),
        ],
        { stdin: "ignore", windowsHide: true },
      );
      if (child.exitCode !== 0 || !validBinary(path, release))
        throw new Failure(
          5,
          "UPDATE_FAILED",
          "替换失败，请检查文件占用与安装目录权限",
        );
      return {
        version: release.version,
        edition,
        backup: path + ".previous",
        skillSynced: status.installed,
      };
    } finally {
      for (const file of staged) if (regular(file)) unlinkSync(file);
      rmdirSync(dir);
    }
  }
  return replaceBinary(
    path,
    bytes,
    release,
    status.installed ? status.dir : undefined,
  );
}
