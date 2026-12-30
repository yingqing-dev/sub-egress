import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import {
  mkdtempSync,
  existsSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { version } from "../package.json";
import { replaceBinary } from "../apps/cli/src/update";

const home = mkdtempSync(join(tmpdir(), "sub-egress-check-"));
const skillDir = join(home, ".agents/skills/sub-egress");
const target = join(home, "bin", "sub-egress");
const dist = resolve(process.argv[2] ?? "dist/release");
const data = join(home, "data");
const installer = resolve("scripts/install.sh");
function run(command: string[], ok = true) {
  const result = Bun.spawnSync(command, {
    cwd: home,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      DATA_DIR: data,
      DB_PROVIDER: "invalid",
    },
    timeout: 20000,
  });
  if (ok)
    assert.equal(
      result.exitCode,
      0,
      result.stderr.toString() + result.stdout.toString(),
    );
  else assert.notEqual(result.exitCode, 0);
  return result.stdout.toString();
}
function install(...args: string[]) {
  return [
    "bash",
    installer,
    "--dir",
    join(home, "bin"),
    "--from",
    dist,
    ...args,
  ];
}
function verify(edition: string) {
  assert.equal(JSON.parse(run([target, "version"])).data.edition, edition);
  const skillStatus = JSON.parse(run([target, "skill", "status"])).data;
  const agents = skillStatus.targets.find((t: any) => t.target === "agents");
  assert.ok(agents.dir.startsWith(home));
  assert.equal(agents.current, true);
  assert.ok(run([target, "help", "nodes"]).includes("nodes ping"));
  assert.equal(existsSync(data), false);
}
run(install("--edition", "cli"));
verify("cli");
assert.match(run([target]), /sub-egress/);
assert.equal(
  JSON.parse(run([target, "serve"], false)).code,
  "SERVER_NOT_INCLUDED",
);
assert.equal(
  JSON.parse(
    run([target, "update", "check", "--from", dist, "--edition", "full"]),
  ).data.available,
  true,
);
run([target, "update", "--from", dist, "--edition", "full"]);
verify("full");
const service = Bun.spawn([target, "serve", "--no-open"], {
  cwd: home,
  env: {
    HOME: home,
    PATH: process.env.PATH,
    DATA_DIR: join(home, "service"),
    PORT: "18243",
    PREVIEW: "1",
  },
  stdout: "ignore",
  stderr: "ignore",
});
try {
  for (
    let i = 0;
    i < 100 && !existsSync(join(home, "service", "setup-code"));
    i++
  )
    await Bun.sleep(50);
  assert.ok(existsSync(join(home, "service", "setup-code")));
  const blocked = run(
    [target, "update", "--from", dist, "--edition", "cli"],
    false,
  );
  assert.equal(JSON.parse(blocked).code, "SERVICE_ACTIVE");
  assert.equal(service.exitCode, null);
} finally {
  service.kill();
  await service.exited;
}
run([target, "update", "--from", dist, "--edition", "cli"]);
verify("cli");
run(install("--edition", "full"));
verify("full");
assert.equal(JSON.parse(run([target, "unknown"], false)).code, "USAGE");
run(install("--edition", "cli"));
verify("cli");
run(install("--rollback"));
verify("full");
const asset = "sub-egress-cli-" + process.platform + "-" + process.arch;
const release = JSON.parse(readFileSync(join(dist, asset + ".json"), "utf8"));
assert.equal(release.version, version);
const bytes = readFileSync(join(dist, asset));
assert.throws(() =>
  replaceBinary(target, bytes, { ...release, sha256: "invalid" }, skillDir),
);
verify("full");
replaceBinary(target, bytes, release, skillDir);
verify("cli");
const skillFile = join(skillDir, "SKILL.md");
writeFileSync(skillFile, "custom");
run(install("--edition", "full"), false);
assert.equal(JSON.parse(run([target, "version"])).data.edition, "cli");
assert.equal(readFileSync(skillFile, "utf8"), "custom");
copyFileSync(join(dist, asset + ".json"), join(home, asset + ".json"));
writeFileSync(join(home, asset), "invalid");
run(
  [
    "bash",
    installer,
    "--dir",
    join(home, "bin"),
    "--from",
    home,
    "--edition",
    "cli",
  ],
  false,
);
assert.equal(JSON.parse(run([target, "version"])).data.edition, "cli");
console.log("双发行包安装、升级、回退、校验、Skill 冲突与隔离通过");
