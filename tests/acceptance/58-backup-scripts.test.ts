// Acceptance tests for ticket #58, criteria 1, 3 and 5: scripts/backup/make.sh
// and restore.sh against a real Postgres. Needs bash, gpg, pg_dump,
// pg_restore and psql and a reachable server (CI has one: user and password
// app). Where a tool is missing the tests skip with the reason, except in CI
// (process.env.CI), where a missing tool fails them.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../..");
const make = path.join(root, "scripts/backup/make.sh");
const restore = path.join(root, "scripts/backup/restore.sh");
const ADMIN =
  process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/app";
const PASS = "correct horse battery staple";

const run = (cmd: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync(cmd, args, {
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 25_000,
  });
const have = (cmd: string) => {
  const r = run(cmd, ["--version"]);
  return !r.error && r.status === 0;
};
const missingTool = ["bash", "gpg", "pg_dump", "pg_restore", "psql"].find(
  (t) => !have(t),
);
const serverUp =
  !missingTool && run("psql", [ADMIN, "-Atc", "select 1"]).status === 0;
const why = missingTool
  ? `${missingTool} is not installed`
  : !serverUp
    ? "no Postgres server reachable at DATABASE_URL"
    : "";

/** it() that skips locally when tools are missing, and fails in CI. */
function itEnv(name: string, fn: () => void | Promise<void>) {
  if (why && !process.env.CI) return it.skip(`${name} (skipped: ${why})`, fn);
  return it(name, async () => {
    if (why) throw new Error(`CI needs: ${why}`);
    expect(existsSync(make), "scripts/backup/make.sh exists").toBe(true);
    expect(existsSync(restore), "scripts/backup/restore.sh exists").toBe(true);
    await fn();
  });
}

const dir = mkdtempSync(path.join(tmpdir(), "backup58-"));
const created: string[] = [];
const sql = (url: string, q: string) => {
  const r = run("psql", [url, "-v", "ON_ERROR_STOP=1", "-qAtc", q]);
  expect(r.status, r.stderr).toBe(0);
};
function newDb(): string {
  const name = `t58_${Math.random().toString(36).slice(2, 10)}`;
  sql(ADMIN, `create database ${name}`);
  created.push(name);
  return ADMIN.replace(/\/[^/]*$/, `/${name}`);
}
function sourceDb(): string {
  const url = newDb();
  sql(
    url,
    `create table orders_secret (id int primary key, note text);
     insert into orders_secret select g, 'private note ' || g from generate_series(1,5) g;
     create table members_x (id int primary key);
     insert into members_x select g from generate_series(1,3) g;
     create table empty_x (id int);`,
  );
  return url;
}
const makeFile = (url: string, name = "b.gpg") => {
  const out = path.join(dir, name);
  const r = run("bash", [make, out], {
    DATABASE_URL: url,
    BACKUP_PASSPHRASE: PASS,
  });
  return { out, r };
};
const count = (url: string, table: string) =>
  run("psql", [url, "-qAtc", `select count(*) from ${table}`]).stdout.trim();

afterAll(() => {
  for (const n of created)
    run("psql", [ADMIN, "-qc", `drop database if exists ${n} with (force)`]);
  rmSync(dir, { recursive: true, force: true });
});

describe("Make and restore a backup (criteria 1 and 3)", () => {
  itEnv(
    "Confirm make.sh writes one encrypted file that is not a plain dump or tar",
    () => {
      const { out, r } = makeFile(sourceDb());
      expect(r.status, r.stderr).toBe(0);
      const bytes = readFileSync(out);
      expect(bytes.length).toBeGreaterThan(100);
      expect(bytes.subarray(0, 5).toString("latin1")).not.toBe("PGDMP");
      expect(bytes.subarray(257, 262).toString("latin1")).not.toBe("ustar");
      expect(bytes.includes(Buffer.from("orders_secret"))).toBe(false);
      expect(bytes.includes(Buffer.from("private note"))).toBe(false);
      // gpg can read it only with the passphrase.
      const noPass = run("gpg", [
        "--batch",
        "--pinentry-mode",
        "loopback",
        "--passphrase",
        "wrong",
        "-d",
        out,
      ]);
      expect(noPass.status).not.toBe(0);
    },
  );

  itEnv(
    "Confirm restoring last night's file into an empty scratch database gives the same row counts and prints Row counts match",
    () => {
      const src = sourceDb();
      const { out, r } = makeFile(src);
      expect(r.status, r.stderr).toBe(0);
      const scratch = newDb();
      const res = run("bash", [restore, out, scratch], {
        BACKUP_PASSPHRASE: PASS,
      });
      expect(res.status, res.stdout + res.stderr).toBe(0);
      expect(res.stdout + res.stderr).toContain("Row counts match");
      for (const t of ["orders_secret", "members_x", "empty_x"]) {
        expect(count(scratch, t), t).toBe(count(src, t));
      }
      expect(count(scratch, "orders_secret")).toBe("5");
    },
  );

  itEnv(
    "Confirm restore.sh with the wrong passphrase fails and restores nothing",
    () => {
      const { out } = makeFile(sourceDb());
      const scratch = newDb();
      const res = run("bash", [restore, out, scratch], {
        BACKUP_PASSPHRASE: "wrong",
      });
      expect(res.status).not.toBe(0);
      expect(res.stdout + res.stderr).not.toContain("Row counts match");
      const tables = run("psql", [
        scratch,
        "-qAtc",
        "select count(*) from pg_tables where schemaname='public'",
      ]);
      expect(tables.stdout.trim()).toBe("0");
    },
  );

  itEnv(
    "Confirm restore.sh fails and names the tables that differ, never their counts",
    () => {
      const { out } = makeFile(sourceDb());
      const scratch = newDb();
      // A table the backup never had, with a distinctive number of rows.
      sql(
        scratch,
        "create table stray_tbl (id int); insert into stray_tbl select g from generate_series(1,4242) g",
      );
      const res = run("bash", [restore, out, scratch], {
        BACKUP_PASSPHRASE: PASS,
      });
      const all = res.stdout + res.stderr;
      expect(res.status).not.toBe(0);
      expect(all).not.toContain("Row counts match");
      expect(all).toContain("stray_tbl");
      expect(all).not.toContain("4242");
    },
  );
});

describe("Logs stay clean (criterion 5)", () => {
  const badUrl = "postgres://someone:hunter2@secret-host.invalid:5432/db";
  const leaks = (s: string) => {
    expect(s).not.toContain("secret-host");
    expect(s).not.toContain("hunter2");
  };

  itEnv(
    "Confirm make.sh failing in GitHub Actions prints no database address or password",
    () => {
      const out = path.join(dir, "bad.gpg");
      const r = run("bash", [make, out], {
        DATABASE_URL: badUrl,
        BACKUP_PASSPHRASE: PASS,
        GITHUB_ACTIONS: "true",
      });
      expect(r.status).not.toBe(0);
      expect(r.stdout + r.stderr).not.toBe("");
      leaks(r.stdout + r.stderr);
    },
  );

  itEnv(
    "Confirm restore.sh failing in GitHub Actions prints no database address, password or data",
    () => {
      const { out } = makeFile(sourceDb());
      const r = run("bash", [restore, out, badUrl], {
        BACKUP_PASSPHRASE: PASS,
        GITHUB_ACTIONS: "true",
      });
      expect(r.status).not.toBe(0);
      leaks(r.stdout + r.stderr);
      const w = run("bash", [restore, out, newDb()], {
        BACKUP_PASSPHRASE: "wrong",
        GITHUB_ACTIONS: "true",
      });
      expect(w.status).not.toBe(0);
      expect(w.stdout + w.stderr).not.toContain("private note");
    },
  );
});
