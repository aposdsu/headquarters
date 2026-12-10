import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Runs a command (`pnpm exec <args>`) on Linux, as CI does: here if this is
// Linux, otherwise in Playwright's Linux image at the version package.json
// pins, which needs Docker. `pnpm screenshots:update` uses it, so pictures
// saved on Windows or macOS match CI's (tests/README.md).

const args = ["exec", ...process.argv.slice(2)];

function run(cmd: string, cmdArgs: string[]): never {
  const r = spawnSync(cmd, cmdArgs, { stdio: "inherit" });
  if (r.error) console.error(`Couldn't run ${cmd}: ${r.error.message}`);
  process.exit(r.status ?? 1);
}

if (process.platform === "linux") run("pnpm", args);

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
  devDependencies: Record<string, string>;
};
const version = pkg.devDependencies["@playwright/test"];
// ponytail: installs packages in a fresh container each run (about a minute);
// keep a pnpm store volume if that starts to hurt.
run("docker", [
  "run",
  "--rm",
  "-v",
  `${process.cwd()}:/work`,
  // Linux's own node_modules and build, so this machine's stay untouched.
  "-v",
  "/work/node_modules",
  "-v",
  "/work/.next",
  "-w",
  "/work",
  `mcr.microsoft.com/playwright:v${version}-noble`,
  "bash",
  "-c",
  `corepack enable && pnpm install --frozen-lockfile && pnpm ${args.join(" ")}`,
]);
