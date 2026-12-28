import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { version } from "../package.json";
const { arch, platform } = process.argv.includes("--windows-x64")
  ? { arch: "x64", platform: "win32" }
  : process;
const dest = "dist/release/";
mkdirSync(dest, { recursive: true });
for (const edition of ["full", "cli"]) {
  if (platform === "win32" && edition === "full") continue;
  const suffix = platform === "win32" ? ".exe" : "";
  const source = "dist/sub-egress" + (edition === "cli" ? "-cli" : "") + suffix;
  const asset = ["sub-egress", edition, platform, arch].join("-") + suffix;
  const sha256 = createHash("sha256")
    .update(readFileSync(source))
    .digest("hex");
  const files = [asset];
  if (platform === "darwin" && arch === "arm64" && edition === "full")
    files.push("sub-egress-darwin-arm64");
  for (const file of files) {
    copyFileSync(source, dest + file);
    writeFileSync(dest + file + ".sha256", sha256 + "  " + file + "\n");
  }
  writeFileSync(
    dest + asset + ".json",
    JSON.stringify(
      { asset, edition, version, platform, arch, sha256 },
      null,
      2,
    ) + "\n",
  );
}
