import { runCli } from "../apps/cli/src/cli";
const args = process.argv.slice(2);
if (
  args.length === 0 ||
  (args.length === 1 && ["--no-open", "serve"].includes(args[0]!)) ||
  (args.length === 2 && args[0] === "serve" && args[1] === "--no-open")
) {
  await import("../apps/api/src/production");
} else await runCli(args, "full");
