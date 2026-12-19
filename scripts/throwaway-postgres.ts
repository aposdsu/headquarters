// A throwaway Postgres 17 in Docker for a local test run, so no shared
// database is ever touched. The caller removes it when the run ends, with
// docker("rm", "--force", name) in a finally block.

import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { staleNames } from "./e2e-stale.ts";

// The same user, password and database CI's Postgres has. host is host:port.
export const postgresURL = (host: string) => `postgres://app:app@${host}/app`;

export function docker(...dockerArgs: string[]) {
  const r = spawnSync("docker", dockerArgs, { encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim() };
}

export function exitUnlessDockerRuns() {
  if (docker("info").ok) return;
  console.error(
    "Docker isn't running. Start Docker Desktop, wait until it says it's running, then try again.",
  );
  process.exit(1);
}

// A name that tells which run owns the database. A crashed or killed run never
// reaches its cleanup and leaves its database running, so this also removes
// the ones whose run is gone. Runs still going are left alone.
export function newPostgresName() {
  const leftovers = staleNames(
    docker("ps", "--filter", "name=hq-e2e-", "--format", "{{.Names}}")
      .out.split(/\s+/)
      .filter(Boolean),
  );
  if (leftovers.length > 0) docker("rm", "--force", ...leftovers);
  return `hq-e2e-${process.pid}-${Date.now()}`;
}

// Starts it and waits until it takes connections. dockerArgs go to `docker
// run`, for example to publish its port. Throws if it doesn't start, or if
// stopped() turns true while waiting.
export async function startPostgres(
  name: string,
  dockerArgs: string[],
  stopped: () => boolean,
) {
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
      ...dockerArgs,
      "postgres:17",
    ],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  if (run.status !== 0) throw new Error("Docker couldn't start Postgres.");

  // Over TCP: while it sets itself up, Postgres listens on its socket only.
  for (let i = 0; i < 120 && !stopped(); i++) {
    if (docker("exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "app").ok)
      return;
    await sleep(500);
  }
  throw new Error(
    stopped() ? "Stopped." : "Postgres didn't start within a minute.",
  );
}
