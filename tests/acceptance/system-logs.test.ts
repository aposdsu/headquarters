/* eslint-disable @typescript-eslint/no-explicit-any */
// The Logs page's storage rules, with no screen, so these are Vitest
// integration tests (PGlite).
//
// The surface these tests build to:
//   server/logs/errors.ts
//     MAX_ERRORS: number   the most distinct errors kept
//     recordError(db, { message, location, appVersion?, page? }): Promise<void>
//       The same message and location is one row whose times counts each
//       time and whose last seen moves; a flood of different ones never
//       keeps more than MAX_ERRORS rows, the newest staying.
//   The daily sweep's tasks (server/jobs/handlers.ts dailyTasks) delete, as
//   of today: errors whose last seen is over 90 days ago, emails and jobs
//   over 90 days old, sign-ins over 12 months old. Changes (audit_log) stay.
//   Tables: see system-logs-helpers.ts.
import { afterEach, describe, expect, it } from "vitest";
import {
  seedChange,
  seedEmail,
  seedError,
  seedJob,
  seedSignIn,
  type Sql,
} from "./system-logs-helpers.ts";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const NOW = new Date("2027-06-15T14:00:00Z");
const daysBefore = (n: number) =>
  new Date(NOW.getTime() - n * 86_400_000).toISOString();

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOW);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const t = await createTestDb();
  open.push(t);
  const sql = t.db.$client as Sql;
  const count = async (table: string) =>
    Number(
      (await sql.query(`select count(*)::int as n from ${table}`)).rows[0]!.n,
    );
  return { db: t.db, sql, count };
}

describe("system logs storage", () => {
  it("Confirm a flood of different errors keeps no more than the fixed number of errors, and the newest stay", async () => {
    const w = await world();
    const errors = await load("@root/server/logs/errors.ts");
    const max: number = errors.MAX_ERRORS;
    expect(Number.isInteger(max) && max > 0).toBe(true);
    const clock = await load("@root/server/clock.ts");
    for (let i = 0; i < max + 25; i++) {
      // Each error is seen a second after the last, so "newest" never ties.
      clock.pinClock(new Date(NOW.getTime() + i * 1000));
      await errors.recordError(w.db, {
        message: `Flood ${i}`,
        location: "app/x.tsx:1",
      });
    }
    expect(await w.count("error_log")).toBeLessThanOrEqual(max);
    const newest = await w.sql.query(
      "select 1 from error_log where message = $1",
      [`Flood ${max + 24}`],
    );
    expect(newest.rows).toHaveLength(1);
  });

  it("Confirm the same error recorded again is one row with its times counted", async () => {
    const w = await world();
    const errors = await load("@root/server/logs/errors.ts");
    for (let i = 0; i < 5; i++) {
      await errors.recordError(w.db, {
        message: "Same",
        location: "app/y.tsx:2",
      });
    }
    const rows = (await w.sql.query("select times from error_log")).rows;
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!.times)).toBe(5);
  });

  it("Confirm the daily clean-up removes errors 90 days after they were last seen, emails and jobs after 90 days and sign-ins after 12 months, and keeps changes and anything newer", async () => {
    const w = await world();
    const { dailyTasks } = await load("@root/server/jobs/handlers.ts");
    // Seen first long ago but last seen recently stays: the 90 days run from the last time.
    await seedError(
      {
        message: "recent",
        firstSeen: daysBefore(400),
        lastSeen: daysBefore(89),
      },
      w.sql,
    );
    await seedError(
      {
        message: "stale",
        firstSeen: daysBefore(100),
        lastSeen: daysBefore(91),
      },
      w.sql,
    );
    await seedEmail(
      { kind: "new mail", status: "sent", at: daysBefore(89) },
      w.sql,
    );
    await seedEmail(
      { kind: "old mail", status: "failed", at: daysBefore(91) },
      w.sql,
    );
    await seedJob(
      { job: "new job", status: "done", at: daysBefore(89) },
      w.sql,
    );
    await seedJob(
      { job: "old job", status: "failed", at: daysBefore(91) },
      w.sql,
    );
    // 11 months and 13 months before 2027-06-15.
    await seedSignIn(
      { adminId: null, status: "signed-in", at: "2026-07-20T10:00:00Z" },
      w.sql,
    );
    await seedSignIn(
      { adminId: null, status: "wrong-code", at: "2026-05-10T10:00:00Z" },
      w.sql,
    );
    await seedChange("ancient change", "2020-01-01T00:00:00Z", w.sql);

    for (const task of dailyTasks) {
      // Another feature's daily work failing here isn't this test's business.
      await task({ db: w.db, qstash: null }).catch(() => {});
    }

    const names = async (q: string) =>
      (await w.sql.query(q)).rows.map((r) => Object.values(r)[0]);
    expect(await names("select message from error_log")).toEqual(["recent"]);
    expect(await names("select kind from email_log")).toEqual(["new mail"]);
    expect(await names("select job from job_log")).toEqual(["new job"]);
    expect(await names("select status from system_sign_in_log")).toEqual([
      "signed-in",
    ]);
    expect(
      await names(
        "select record_name from audit_log where record_name = 'ancient change'",
      ),
    ).toEqual(["ancient change"]);
  });
});
