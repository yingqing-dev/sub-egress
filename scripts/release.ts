import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const noPush = args.includes("--no-push");
const allowDirty = args.includes("--allow-dirty");

function readFlag(name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  return args[index + 1];
}

const verifyUrl =
  readFlag("--verify-url") ?? process.env.SUB_EGRESS_RELEASE_URL;
const bump = args.find((arg, index) => {
  if (arg.startsWith("--")) return false;
  if (index > 0 && args[index - 1] === "--verify-url") return false;
  return true;
});

if (!bump) {
  console.error(
    "用法: bun run release <patch|minor|major|x.y.z> [--dry-run] [--no-push] [--verify-url <url>]",
  );
  process.exit(1);
}

function run(cmd: string[], capture = false): string {
  const proc = Bun.spawnSync(cmd, {
    cwd: root,
    stdout: capture ? "pipe" : "inherit",
    stderr: capture ? "pipe" : "inherit",
  });
  if (proc.exitCode !== 0) {
    const err = capture ? (proc.stderr?.toString().trim() ?? "") : "";
    throw new Error(`命令失败 (${cmd.join(" ")})${err ? `: ${err}` : ""}`);
  }
  return capture ? (proc.stdout?.toString().trim() ?? "") : "";
}

function nextVersion(current: string, spec: string): string {
  if (/^\d+\.\d+\.\d+$/.test(spec)) return spec;
  const match = current.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) throw new Error(`当前版本号格式异常: ${current}`);
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (spec === "patch") return `${major}.${minor}.${patch + 1}`;
  if (spec === "minor") return `${major}.${minor + 1}.0`;
  if (spec === "major") return `${major + 1}.0.0`;
  throw new Error(`不支持的版本参数: ${spec}`);
}

function changelogSection(text: string, version: string): string {
  const marker = `## [${version}]`;
  const start = text.indexOf(marker);
  if (start === -1) return "";
  const rest = text.slice(start + marker.length);
  const next = rest.search(/\n## \[/);
  return (next === -1 ? rest : rest.slice(0, next)).trim();
}

const pkgPath = resolve(root, "package.json");
const pkgText = readFileSync(pkgPath, "utf8");
const current = (JSON.parse(pkgText) as { version: string }).version;
const target = nextVersion(current, bump);
const tag = `v${target}`;

const branch = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], true);
if (branch !== "main" && !dryRun) {
  throw new Error(`请在 main 分支发布（当前: ${branch}）`);
}
const dirty = run(["git", "status", "--porcelain"], true);
if (dirty && !dryRun && !allowDirty) {
  throw new Error(`工作区有未提交变更，请先提交或使用 --dry-run:\n${dirty}`);
}

const changelog = readFileSync(resolve(root, "CHANGELOG.md"), "utf8");
if (!changelogSection(changelog, target)) {
  const hint = `CHANGELOG.md 缺少非空的 ## [${target}] 条目，请先补充本次变更与升级/回滚说明再发布。`;
  if (dryRun) {
    console.warn(`[dry-run] 提示: ${hint}`);
  } else {
    throw new Error(hint);
  }
}
if (run(["git", "tag", "--list", tag], true)) {
  throw new Error(`标签 ${tag} 已存在，请换一个版本号或确认是否已发布。`);
}

console.log(`准备发布: ${current} -> ${target} (${tag})`);

const updates: Array<{ file: string; from: string; to: string }> = [
  {
    file: "package.json",
    from: `"version": "${current}"`,
    to: `"version": "${target}"`,
  },
  {
    file: "k8s/deployment.yaml",
    from: `image: sub-egress:${current}`,
    to: `image: sub-egress:${target}`,
  },
  {
    file: "README.md",
    from: `## ${current} 快速开始`,
    to: `## ${target} 快速开始`,
  },
];

for (const item of updates) {
  const path = resolve(root, item.file);
  const content = readFileSync(path, "utf8");
  if (!content.includes(item.from)) {
    throw new Error(`${item.file} 中未找到预期版本文本: ${item.from}`);
  }
  if (dryRun) {
    console.log(`[dry-run] 将更新 ${item.file}: ${item.from} -> ${item.to}`);
  } else {
    writeFileSync(path, content.replace(item.from, item.to), "utf8");
  }
}

if (dryRun) {
  console.log("[dry-run] 完成检查，未修改文件、未提交、未推送。");
  process.exit(0);
}

run(["bun", "run", "check"]);
run(["bun", "run", "test"]);
run(["bun", "run", "build"]);

const touched = ["package.json", "k8s/deployment.yaml", "README.md", "CHANGELOG.md"];
run(["git", "add", ...touched]);
run(["git", "commit", "-m", `release: ${tag}`]);
run(["git", "tag", "-a", tag, "-m", tag]);

if (noPush) {
  console.log(`已提交并打标签 ${tag}（--no-push，未推送）。`);
  process.exit(0);
}

const remotes = run(["git", "remote"], true)
  .split(/\r?\n/)
  .filter(Boolean);
const targets = ["origin", "gitea"].filter((name) => remotes.includes(name));
if (targets.length === 0) {
  throw new Error("未找到 origin 或 gitea 远端");
}
for (const remote of targets) {
  console.log(`正在推送到 ${remote} ...`);
  run(["git", "push", remote, "main", tag]);
}

if (verifyUrl) {
  const base = verifyUrl.replace(/\/+$/, "");
  console.log(`等待线上版本更新为 ${target}: ${base}/api/version`);
  let matched = false;
  for (let attempt = 1; attempt <= 40; attempt++) {
    try {
      const [verRes, healthRes] = await Promise.all([
        fetch(`${base}/api/version`, { signal: AbortSignal.timeout(5000) }),
        fetch(`${base}/health`, { signal: AbortSignal.timeout(5000) }),
      ]);
      const ver = (await verRes.json()) as { version?: string };
      const health = (await healthRes.json()) as { status?: string };
      if (ver.version === target && health.status === "ok") {
        console.log(`线上已就绪: version=${ver.version}, health=${health.status}`);
        matched = true;
        break;
      }
      console.log(
        `[${attempt}/40] 当前 version=${ver.version ?? "?"}, health=${health.status ?? "?"}`,
      );
    } catch {
      console.log(`[${attempt}/40] 等待响应...`);
    }
    await Bun.sleep(10_000);
  }
  if (!matched) {
    throw new Error(`超时：线上 ${base}/api/version 尚未更新到 ${target}`);
  }
}

console.log(`发布完成: ${tag}`);
if (targets.includes("origin")) {
  console.log(`可运行查看 CI 状态: gh run list --branch ${tag} --limit 5`);
}
