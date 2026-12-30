import {
  chmodSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { skill } from "../apps/cli/src/skill";

const CMD = "sub-egress";

let binDir = join(homedir(), ".local", "bin");
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i]!;
  if (arg === "--dir") {
    const next = args[++i];
    if (!next) throw Error("Expected directory after --dir");
    binDir = resolve(next);
  } else if (arg.startsWith("--dir=")) {
    binDir = resolve(arg.slice("--dir=".length));
  } else {
    throw Error("Usage: bun run link [--dir DIR]");
  }
}

mkdirSync(binDir, { recursive: true });
const target = join(binDir, CMD + (process.platform === "win32" ? ".exe" : ""));
const source = resolve("apps/cli/src/main.ts");
chmodSync(source, 0o755);

const existing = lstatSync(target, { throwIfNoEntry: false });
if (existing) {
  if (!existing.isSymbolicLink()) {
    throw Error("Refusing to overwrite non-symlink command: " + target);
  }
  unlinkSync(target);
}

const status = skill("skill status");
if (
  typeof status === "string" ||
  ("conflicts" in status && status.conflicts.length)
) {
  throw Error("Check skill status before linking");
}

symlinkSync(source, target);
if (process.platform !== "win32" && realpathSync(target) !== source) {
  throw Error("Unexpected link target");
}

// Remove stale ~/.bun/bin/sub-egress entry if present.
const legacyBunBin = join(homedir(), ".bun", "bin", CMD);
const legacy = lstatSync(legacyBunBin, { throwIfNoEntry: false });
if (legacy && legacyBunBin !== target) {
  if (legacy.isSymbolicLink() || legacy.isFile()) {
    unlinkSync(legacyBunBin);
    console.log("Removed stale entry:", legacyBunBin);
  }
}

console.log(skill("skill install"));

if (process.platform !== "win32") {
  const which = Bun.spawnSync(["which", "-a", CMD]);
  const paths =
    which.exitCode === 0
      ? which.stdout
          .toString()
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  if (paths.length > 1) {
    console.warn(
      "WARNING: multiple",
      CMD,
      "entries found in PATH:",
      paths.join(", "),
    );
  } else if (paths.length === 1 && paths[0] !== target) {
    console.warn(
      "WARNING: PATH currently resolves to",
      paths[0],
      "instead of",
      target,
    );
  } else if (!paths.length) {
    console.warn(
      "WARNING:",
      binDir,
      "is not in PATH; add it manually without editing rc files automatically",
    );
  }
  console.log("CLI", target, "PATH", paths[0] ?? "missing");
} else {
  console.log("CLI", target, "PATH", Bun.which(CMD) ?? "missing");
}
