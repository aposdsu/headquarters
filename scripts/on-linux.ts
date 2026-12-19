import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import {
  docker,
  exitUnlessDockerRuns,
  newPostgresName,
  postgresURL,
  startPostgres,
} from "./throwaway-postgres.ts";

// Runs a command (`pnpm exec <args>`) on Linux, as CI does: here if this is
// Linux, otherwise in Playwright's Linux image at the version package.json
// pins, which needs Docker. `pnpm screenshots:update` uses it, so pictures
// saved on Windows or macOS match CI's.
//
// The files go into the container as a copy and only tests/screenshots comes
// back, so no folder is ever mounted: a mounted worktree can land on Docker
// Desktop's file sharing list, and once that worktree is deleted Docker won't
// start.
//
// The container gets what CI's screenshot job has: a throwaway Postgres of its
// own, migrated and seeded, and the same made-up chapter details. Nothing
// comes from this computer's environment or .env files (ignored files are
// never copied in). The database is removed when the run ends, failed or not.

const args = ["exec", ...process.argv.slice(2)];
const BIG = 2 ** 30; // stdout buffers: the repository and pictures as tar

function run(cmd: string, cmdArgs: string[]): never {
  const r = spawnSync(cmd, cmdArgs, { stdio: "inherit" });
  if (r.error) console.error(`Couldn't run ${cmd}: ${r.error.message}`);
  process.exit(r.status ?? 1);
}

if (process.platform === "linux") run("pnpm", args);
exitUnlessDockerRuns();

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

const name = newPostgresName();
// Ctrl+C reaches the container too; wait for it to stop, then remove the
// database. A terminate signal does the same, so the database isn't left behind.
let stopped = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => (stopped = true));

// The values CI's workflow gives every job.
const url = postgresURL("localhost:5432");
const env = {
  DATABASE_URL: url,
  DATABASE_URL_UNPOOLED: url,
  CHAPTER_NAME: "APO",
  CHAPTER_CONTACT_EMAIL: "contact@example.org",
};

let code = 1;
try {
  await startPostgres(name, [], () => stopped);
  // ponytail: installs packages in a fresh container each run (about a minute);
  // keep a pnpm store volume if that starts to hurt.
  const r = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--interactive",
      // Shares the database's network, so it's on localhost:5432 as in CI.
      "--network",
      `container:${name}`,
      ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]),
      `mcr.microsoft.com/playwright:v${version}-noble`,
      "bash",
      "-c",
      // Unpacks the copy from stdin and sends tests/screenshots back on stdout,
      // so everything else it prints goes to stderr. The image's Node has no
      // corepack, so install the pinned pnpm with npm. Migrated and seeded as
      // CI's database is.
      `mkdir /work && cd /work && tar -xf - && { npm install --global --silent ${pkg.packageManager} && pnpm install --frozen-lockfile && pnpm db:migrate && pnpm db:seed && pnpm ${args.join(" ")}; } >&2; code=$?; tar -cf - tests/screenshots; exit $code`,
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
  code = (r.status ?? 1) || (back ?? 1);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
} finally {
  docker("rm", "--force", name);
}
process.exit(code);
