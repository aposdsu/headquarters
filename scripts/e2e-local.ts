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
import { setTimeout as sleep } from "node:timers/promises";
import { staleNames } from "./e2e-stale.ts";

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error(
    "Name the specs to run: pnpm e2e:local tests/acceptance/<spec>.spec.ts",
  );
  process.exit(1);
}

function docker(...dockerArgs: string[]) {
  const r = spawnSync("docker", dockerArgs, { encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim() };
}

if (!docker("info").ok) {
  console.error(
    "Docker isn't running. Start Docker Desktop, wait until it says it's running, then try again.",
  );
  process.exit(1);
}

function isFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = createServer()
      .once("error", () => resolve(false))
      .listen(port, () => server.close(() => resolve(true)));
  });
}

// Eight ports in a row for the app, the switched-off app, the screenshots' app,
// the fake Google, the fake R2, the fake Neon, the fake GitHub and the fake web.
async function freePorts() {
  for (let tries = 0; tries < 50; tries++) {
    const base = 20000 + 8 * Math.floor(Math.random() * 3000);
    const free = await Promise.all(
      [0, 1, 2, 3, 4, 5, 6, 7].map((i) => isFree(base + i)),
    );
    if (free.every(Boolean)) return base;
  }
  throw new Error("Couldn't find eight free ports for the test servers.");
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

// A crashed or killed run never reaches its cleanup and leaves its database
// running, so each start removes the ones whose run is gone. Runs still going
// are left alone.
const leftovers = staleNames(
  docker("ps", "--filter", "name=hq-e2e-", "--format", "{{.Names}}")
    .out.split(/\s+/)
    .filter(Boolean),
);
if (leftovers.length > 0) docker("rm", "--force", ...leftovers);

const name = `hq-e2e-${process.pid}-${Date.now()}`;
// Ctrl+C reaches Playwright too; wait for it to stop, then remove the database.
// A terminate signal does the same, so the database isn't left behind.
let stopped = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => (stopped = true));

let code = 1;
try {
  console.log("Starting a throwaway Postgres in Docker...");
  const run = spawnSync(
    "docker",
    [
      "run",
      "--detach",
      "--rm",
      "--name",
      name,
      "--env",
      "POSTGRES_USER=app",
      "--env",
      "POSTGRES_PASSWORD=app",
      "--env",
      "POSTGRES_DB=app",
      "--publish",
      "127.0.0.1::5432",
      "postgres:17",
    ],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  if (run.status !== 0) throw new Error("Docker couldn't start Postgres.");

  const port = docker("port", name, "5432/tcp").out.split(":").pop();
  // Over TCP: while it sets itself up, Postgres listens on its socket only.
  let ready = false;
  for (let i = 0; i < 120 && !ready && !stopped; i++) {
    ready = docker(
      "exec",
      name,
      "pg_isready",
      "-h",
      "127.0.0.1",
      "-U",
      "app",
    ).ok;
    if (!ready) await sleep(500);
  }
  if (stopped) throw new Error("Stopped.");
  if (!ready) throw new Error("Postgres didn't start within a minute.");

  const url = `postgres://app:app@127.0.0.1:${port}/app`;
  const env = {
    ...process.env,
    // Both, so .env.local's addresses (the shared development database) are
    // never used: migrate prefers DATABASE_URL_UNPOOLED.
    DATABASE_URL: url,
    DATABASE_URL_UNPOOLED: url,
    E2E_PORT: String(await freePorts()),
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
