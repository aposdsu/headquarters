import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

// Runs a command (`pnpm exec <args>`) on Linux, as CI does: here if this is
// Linux, otherwise in Playwright's Linux image at the version package.json
// pins, which needs Docker. `pnpm screenshots:update` uses it, so pictures
// saved on Windows or macOS match CI's (tests/README.md).
//
// The files go into the container as a copy and only tests/screenshots comes
// back, so no folder is ever mounted: a mounted worktree can land on Docker
// Desktop's file sharing list, and once that worktree is deleted Docker won't
// start.

const args = ["exec", ...process.argv.slice(2)];
const BIG = 2 ** 30; // stdout buffers: the repository and pictures as tar

function run(cmd: string, cmdArgs: string[]): never {
  const r = spawnSync(cmd, cmdArgs, { stdio: "inherit" });
  if (r.error) console.error(`Couldn't run ${cmd}: ${r.error.message}`);
  process.exit(r.status ?? 1);
}

if (process.platform === "linux") run("pnpm", args);

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
  packageManager: string;
  devDependencies: Record<string, string>;
};
const version = pkg.devDependencies["@playwright/test"];

// The working tree as git sees it, uncommitted and new files included.
const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8", maxBuffer: BIG },
)
  .split("\0")
  .filter((f) => f && existsSync(f));
const copy = spawnSync("tar", ["--null", "-cf", "-", "-T", "-"], {
  input: files.join("\0"),
  maxBuffer: BIG,
});
if (copy.status !== 0) {
  console.error(`Couldn't pack the files: ${copy.stderr}`);
  process.exit(1);
}

// ponytail: installs packages in a fresh container each run (about a minute);
// keep a pnpm store volume if that starts to hurt.
const r = spawnSync(
  "docker",
  [
    "run",
    "--rm",
    "--interactive",
    `mcr.microsoft.com/playwright:v${version}-noble`,
    "bash",
    "-c",
    // Unpacks the copy from stdin and sends tests/screenshots back on stdout,
    // so everything else it prints goes to stderr. The image's Node has no
    // corepack, so install the pinned pnpm with npm.
    `mkdir /work && cd /work && tar -xf - && { npm install --global --silent ${pkg.packageManager} && pnpm install --frozen-lockfile && pnpm ${args.join(" ")}; } >&2; code=$?; tar -cf - tests/screenshots; exit $code`,
  ],
  { input: copy.stdout, stdio: ["pipe", "pipe", "inherit"], maxBuffer: BIG },
);
if (r.error) console.error(`Couldn't run docker: ${r.error.message}`);
const back = r.stdout?.length
  ? spawnSync("tar", ["-xf", "-"], {
      input: r.stdout,
      stdio: ["pipe", "inherit", "inherit"],
    }).status
  : 1;
if (back !== 0) console.error("Couldn't copy tests/screenshots back.");
process.exit((r.status ?? 1) || (back ?? 1));
