import { existsSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { base } from "./files";
import { skill, skillTargetDir } from "./skill";

const CMD = "sub-egress";

function whichAll(cmd: string): string[] {
  const result = Bun.spawnSync(
    process.platform === "win32" ? ["where.exe", cmd] : ["which", "-a", cmd],
  );
  if (result.exitCode !== 0) {
    const single = Bun.which(cmd);
    return single ? [single] : [];
  }
  return result.stdout
    .toString()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function inspectDir(path: string) {
  if (!existsSync(path)) return { path, exists: false, mode: null };
  const stat = lstatSync(path);
  return {
    path,
    exists: true,
    isDirectory: stat.isDirectory(),
    mode:
      process.platform === "win32"
        ? null
        : "0" + (stat.mode & 0o777).toString(8),
  };
}

export function doctor() {
  const expectedBin = join(
    homedir(),
    ".local",
    "bin",
    CMD + (process.platform === "win32" ? ".exe" : ""),
  );
  const binPaths = whichAll(CMD);
  const warnings: string[] = [];

  if (!binPaths.length) {
    warnings.push(`${CMD} 未在 PATH 中找到，预期入口：${expectedBin}`);
  } else {
    if (binPaths.length > 1) {
      warnings.push(`检测到多个 ${CMD} 入口：${binPaths.join(", ")}`);
    }
    if (binPaths[0] !== expectedBin || !binPaths.includes(expectedBin)) {
      warnings.push(`${CMD} 当前命中 ${binPaths[0]}，预期唯一入口：${expectedBin}`);
    }
  }

  const backupsDir = join(homedir(), ".local", "share", CMD, "backups");
  const dirs = {
    config: inspectDir(base),
    backups: inspectDir(backupsDir),
  };

  if (process.platform !== "win32") {
    for (const [name, info] of Object.entries(dirs)) {
      if (info.exists && info.isDirectory && info.mode && info.mode !== "0700") {
        warnings.push(
          `${name} 目录权限为 ${info.mode}，建议收紧为 0700：${info.path}`,
        );
      }
    }
  }

  const defaultSkillDir = skillTargetDir("agents");
  const skillStatus = skill("skill status", defaultSkillDir);
  if (
    typeof skillStatus !== "string" &&
    "conflicts" in skillStatus &&
    skillStatus.conflicts.length
  ) {
    warnings.push(`默认 Skill 目录存在冲突：${defaultSkillDir}`);
  }

  return {
    expectedBin,
    binPaths,
    dirs,
    skill: skillStatus,
    warnings,
  };
}
