// Runs only the given Playwright specs against a throwaway Postgres in Docker,
// migrated and seeded, then removes it. No shared database is touched.
// Usage: pnpm e2e:local tests/acceptance/<spec>.spec.ts [more specs or Playwright options]
//
// Several can run at once, one per worktree: Docker gives the database a free
// port, and the app servers move to free ports through E2E_PORT
// (tests/support/ports.ts). Nothing from the worktree is mounted into Docker,
// so Docker Desktop's file sharing list never gets a worktree's folder (a
// deleted folder on that list stops Docker from starting).

import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
import {
  docker,
  exitUnlessDockerRuns,
  newPostgresName,
  postgresURL,
  startPostgres,
} from "./throwaway-postgres.ts";

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error(
    "Name the specs to run: pnpm e2e:local tests/acceptance/<spec>.spec.ts",
  );
  process.exit(1);
}

exitUnlessDockerRuns();

function isFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = createServer()
      .once("error", () => resolve(false))
      .listen(port, () => server.close(() => resolve(true)));
  });
}

// Nine ports in a row for the app, the switched-off app, the screenshots' app,
// the fake Google, the fake R2, the fake Neon, the fake GitHub, the fake web and
// the messages service.
async function freePorts() {
  for (let tries = 0; tries < 50; tries++) {
    const base = 20000 + 9 * Math.floor(Math.random() * 3000);
    const free = await Promise.all(
      [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => isFree(base + i)),
    );
    if (free.every(Boolean)) return base;
  }
  throw new Error("Couldn't find nine free ports for the test servers.");
}

function pnpm(pnpmArgs: string[], env: NodeJS.ProcessEnv) {
  // The pnpm that started this script, run directly: no shell, so arguments
  // such as -g "two words" arrive whole on Windows too.
  const pm = process.env.npm_execpath ?? "pnpm";
  const [cmd, pre] = /\.[cm]?js$/.test(pm)
    ? [process.execPath, [pm]]
    : [pm, []];
  return spawnSync(cmd, [...pre, ...pnpmArgs], { stdio: "inherit", env })
    .status;
}

const name = newPostgresName();
// Ctrl+C reaches Playwright too; wait for it to stop, then remove the database.
// A terminate signal does the same, so the database isn't left behind.
let stopped = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => (stopped = true));

let code = 1;
try {
  await startPostgres(name, ["--publish", "127.0.0.1::5432"], () => stopped);
  const port = docker("port", name, "5432/tcp").out.split(":").pop();
  const url = postgresURL(`127.0.0.1:${port}`);
  const env = {
    ...process.env,
    // Both, so .env.local's addresses (the shared development database) are
    // never used: migrate prefers DATABASE_URL_UNPOOLED.
    DATABASE_URL: url,
    DATABASE_URL_UNPOOLED: url,
    E2E_PORT: String(await freePorts()),
    // The messages service starts only for the specs that need it.
    ...(args.some((a) => a.includes("messages-live")) && {
      E2E_MESSAGES: "1",
    }),
  };
  // Only the named specs: without --no-deps, naming an *.alone spec would run
  // the whole suite first. With one in the list everything runs one at a time,
  // since it can't share the database with a spec running beside it.
  const oneAtATime = args.some((a) => a.includes(".alone."))
    ? ["--workers=1"]
    : [];
  const e2e = ["e2e", "--no-deps", ...oneAtATime, ...args];
  for (const step of [["db:migrate"], ["db:seed"], e2e]) {
    code = stopped ? 1 : (pnpm(step, env) ?? 1);
    if (code !== 0) break;
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
} finally {
  docker("rm", "--force", name);
}
process.exit(code);
