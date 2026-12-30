import {
  existsSync,
  readFileSync,
  renameSync,
  cpSync,
  lstatSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
} from "node:fs";
import { join, resolve, dirname, basename } from "node:path";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { help, version, Failure } from "./commands";
import { ensureDir, regular, save, read } from "./files";
import main from "../skills/sub-egress/SKILL.md" with { type: "text" };
import setup from "../skills/sub-egress/references/setup.md" with { type: "text" };
import nodes from "../skills/sub-egress/references/nodes.md" with { type: "text" };
import routes from "../skills/sub-egress/references/routes.md" with { type: "text" };
import regions from "../skills/sub-egress/references/regions.md" with { type: "text" };
import errors from "../skills/sub-egress/references/errors.md" with { type: "text" };

const files: Record<string, string> = { "SKILL.md": main };
for (const [key, body] of Object.entries({
  setup,
  nodes,
  routes,
  regions,
  errors,
  commands: "# 命令索引\n\n    " + help().replaceAll("\n", "\n    ") + "\n",
}))
  files["references/" + key + ".md"] = body;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const hashes = Object.fromEntries(
  Object.entries(files).map(([k, v]) => [k, hash(v)]),
);
const manifest = ".sub-egress.json";
export const SKILL_TARGETS = ["agents", "claude", "codex", "agy"] as const;
export type SkillTarget = (typeof SKILL_TARGETS)[number];
export function skillTargetDir(target: SkillTarget, home = homedir()) {
  switch (target) {
    case "agents":
      return join(home, ".agents", "skills", "sub-egress");
    case "claude":
      return join(home, ".claude", "skills", "sub-egress");
    case "codex":
      return join(home, ".codex", "skills", "sub-egress");
    case "agy":
      return join(home, ".gemini", "antigravity", "skills", "sub-egress");
  }
}
export function skill(action: string, directory?: string, force = false) {
  if (action === "skill dump") return main;
  const dir = resolve(directory ?? skillTargetDir("agents"));
  if (
    dir === dirname(dir) ||
    dir === homedir() ||
    (directory &&
      dir === process.cwd() &&
      ["skill install", "skill uninstall"].includes(action))
  )
    throw new Failure(2, "UNSAFE_PATH", "请选择独立的 Skill 子目录");
  const file = join(dir, manifest);
  const present = !!lstatSync(dir, { throwIfNoEntry: false });
  if (present && !lstatSync(dir).isDirectory())
    throw new Failure(5, "UNSAFE_PATH", "Skill 目录必须是普通目录");
  const prev = regular(file)
    ? read<{ version: string; hashes: Record<string, string> }>(file)
    : null;
  if (action === "skill uninstall") {
    if (!present) {
      return {
        dir,
        installed: false,
        existed: false,
        uninstalled: false,
        removed: [] as string[],
      };
    }
    if (!prev) {
      throw new Failure(7, "SKILL_CONFLICT", "未受管目录，拒绝删除", { dir });
    }
    const removed: string[] = [];
    for (const name of Object.keys(prev.hashes ?? {})) {
      if (!/^(?:SKILL\.md|references\/[a-zA-Z0-9_-]+\.md)$/.test(name))
        continue;
      const target = join(dir, name);
      if (regular(target)) {
        unlinkSync(target);
        removed.push(name);
      }
    }
    if (regular(file)) {
      unlinkSync(file);
      removed.push(manifest);
    }
    const refs = join(dir, "references");
    if (
      existsSync(refs) &&
      lstatSync(refs).isDirectory() &&
      !readdirSync(refs).length
    ) {
      rmdirSync(refs);
    }
    const remaining = readdirSync(dir);
    if (!remaining.length) rmdirSync(dir);
    return {
      dir,
      installed: false,
      existed: true,
      uninstalled: true,
      removed,
      remaining,
    };
  }
  const conflicts: string[] = [];
  if (present && !prev && readdirSync(dir).length) conflicts.push("未受管目录");
  const refs = join(dir, "references");
  if (
    lstatSync(refs, { throwIfNoEntry: false }) &&
    !lstatSync(refs).isDirectory()
  )
    conflicts.push("references");
  if (!conflicts.length)
    for (const name of Object.keys(files)) {
      const target = join(dir, name);
      if (
        lstatSync(target, { throwIfNoEntry: false }) &&
        (!regular(target) ||
          hash(readFileSync(target, "utf8")) !== prev?.hashes[name])
      )
        conflicts.push(name);
    }
  const current =
    prev?.version === version &&
    !conflicts.length &&
    Object.keys(files).every(
      (k) => prev.hashes[k] === hashes[k] && regular(join(dir, k)),
    );
  const status = {
    dir,
    installed: !!prev,
    current,
    version: prev?.version ?? null,
    bundled: version,
    conflicts,
  };
  if (action === "skill status" || (action === "skill install" && current && !force))
    return status;
  if (action === "skill install" && !force && conflicts.length)
    throw new Failure(
      7,
      "SKILL_CONFLICT",
      "本地文件有修改，可用 --dir 导出后比对",
      status,
    );
  if (
    action === "skill install" &&
    force &&
    present &&
    !prev &&
    readdirSync(dir).length
  )
    throw new Failure(7, "SKILL_CONFLICT", "未受管目录，拒绝覆盖", status);
  ensureDir(dirname(dir));
  const stage = join(
    dirname(dir),
    "." + basename(dir) + "-" + crypto.randomUUID(),
  );
  ensureDir(stage);
  if (present) cpSync(dir, stage, { recursive: true, verbatimSymlinks: true });
  for (const [name, body] of Object.entries(files))
    save(join(stage, name), body);
  save(join(stage, manifest), JSON.stringify({ version, hashes }));
  const backup = stage + ".previous";
  if (present) renameSync(dir, backup);
  try {
    renameSync(stage, dir);
  } catch (e) {
    if (present) renameSync(backup, dir);
    throw e;
  }
  return {
    ...status,
    installed: true,
    current: true,
    version,
    conflicts: [],
    backup: present ? backup : undefined,
  };
}
export function skillForOptions(
  action: string,
  options: {
    dir?: string;
    target?: SkillTarget[];
    all?: boolean;
    force?: boolean;
  },
) {
  if (action === "skill dump") return skill(action);
  if (action === "skill status" && options.all)
    throw new Failure(
      2,
      "USAGE",
      "skill status 默认检查全部 4 个内置目标，不支持 --all",
    );
  if (action === "skill uninstall" && options.all)
    throw new Failure(
      2,
      "USAGE",
      "skill uninstall 不支持 --all，请指定 --target 或 --dir",
    );
  if (action === "skill uninstall" && options.force)
    throw new Failure(2, "USAGE", "skill uninstall 不支持 --force");
  if (action === "skill install" && options.all && !options.force)
    throw new Failure(
      2,
      "USAGE",
      "skill install --all 需要显式传入 --force：请运行 sub-egress skill install --all --force",
    );
  const chosen = [
    options.dir ? 1 : 0,
    options.target ? 1 : 0,
    options.all ? 1 : 0,
  ].reduce((a, b) => a + b, 0);
  if (chosen > 1)
    throw new Failure(2, "USAGE", "--dir、--target 与 --all 互斥");
  const force = action === "skill install" && !!options.force;
  if (options.dir) return skill(action, options.dir, force);
  if (action === "skill status" && !options.target) {
    return {
      targets: SKILL_TARGETS.map((target) => ({
        target,
        ...(skill(action, skillTargetDir(target), false) as object),
      })),
    };
  }
  const targets = options.all
    ? [...SKILL_TARGETS]
    : options.target
      ? [...new Set(options.target)]
      : (["agents"] as SkillTarget[]);
  if (targets.length === 1)
    return skill(action, skillTargetDir(targets[0]!), force);
  return {
    targets: targets.map((target) => ({
      target,
      ...(skill(action, skillTargetDir(target), force) as object),
    })),
  };
}
