import {
  existsSync,
  readFileSync,
  renameSync,
  cpSync,
  lstatSync,
  readdirSync,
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
export function skill(action: string, directory?: string) {
  if (action === "skill dump") return main;
  const dir = resolve(
    directory ?? join(homedir(), ".agents", "skills", "sub-egress"),
  );
  if (
    dir === dirname(dir) ||
    dir === homedir() ||
    (directory && dir === process.cwd() && action === "skill install")
  )
    throw new Failure(2, "UNSAFE_PATH", "请选择独立的 Skill 子目录");
  const file = join(dir, manifest);
  const present = existsSync(dir);
  if (present && !lstatSync(dir).isDirectory())
    throw new Failure(5, "UNSAFE_PATH", "Skill 目录必须是普通目录");
  const prev = regular(file)
    ? read<{ version: string; hashes: Record<string, string> }>(file)
    : null;
  const conflicts: string[] = [];
  if (present && !prev && readdirSync(dir).length) conflicts.push("未受管目录");
  const refs = join(dir, "references");
  if (existsSync(refs) && !lstatSync(refs).isDirectory())
    conflicts.push("references");
  if (!conflicts.length)
    for (const name of Object.keys(files)) {
      const target = join(dir, name);
      if (
        existsSync(target) &&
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
  if (action === "skill status" || current) return status;
  if (conflicts.length)
    throw new Failure(
      7,
      "SKILL_CONFLICT",
      "本地文件有修改，可用 --dir 导出后比对",
      status,
    );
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
    backup: present ? backup : undefined,
  };
}
