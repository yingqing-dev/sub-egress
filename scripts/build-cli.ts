import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { version } from "../package.json";
const cross = process.argv.find((arg) => arg.startsWith("--cross="))?.slice(8);
if (cross && !["darwin-arm64", "linux-x64", "windows-x64"].includes(cross))
  throw Error("不支持的交叉编译目标");
const platform = cross
  ? cross === "windows-x64"
    ? "win32"
    : cross.split("-")[0]!
  : process.platform;
const arch = cross ? cross.split("-")[1]! : process.arch;
const directory = cross ? "dist/cross/" + cross + "/" : "dist/";
const dest = cross ? "dist/cross/release/" : "dist/release/";
mkdirSync(dest, { recursive: true });
for (const edition of ["full", "cli"]) {
  if (platform === "win32" && edition === "full") continue;
  const suffix = platform === "win32" ? ".exe" : "";
  const source =
    directory + "sub-egress" + (edition === "cli" ? "-cli" : "") + suffix;
  if (cross) {
    mkdirSync(directory, { recursive: true });
    const entry =
      edition === "cli"
        ? ["apps/cli/src/main.ts"]
        : ["--root", ".", "--asset", "./apps/web/dist", "scripts/entry.ts"];
    const result = Bun.spawnSync(
      [
        process.execPath,
        "build",
        "--compile",
        "--target=bun-" + cross,
        ...entry,
        "--outfile",
        source,
      ],
      { stdout: "inherit", stderr: "inherit" },
    );
    if (result.exitCode !== 0)
      throw Error("交叉编译失败 " + cross + " " + edition);
  }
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
