// Acceptance tests for what the System page reads and who may see it. Vitest
// integration tests (PGlite) with Neon faked by an injected fetch: nothing here
// ever calls Neon for real. Project modules are loaded with load() so a
// missing module fails only the test that needs it.
//
// Assumptions the build must meet:
// - The page is /system. The system admin login sees it, and so does a chapter
//   admin who has been given "see the System page". Any other member, an admin
//   without that grant included, is refused.
// - The grant is a row in a new table system_grants (member_id uuid, references
//   members; permission text; granted_at; primary key (member_id, permission)),
//   permission name "see-the-system-page". It is not one of the permissions in
//   server/permissions/list.ts, so it never shows on the Permissions page.
//   Removing someone's admin row means they no longer see the page even if the
//   grant row remains.
// - Neon is read on the server when the page renders, never in the background,
//   through the project-details call the database-hours alert already makes. An
//   optional env var NEON_API_URL (default https://console.neon.tech/api/v2)
//   moves that call, so end-to-end tests can point it at a fake.
// - The interface these tests build to:
//   server/system-page.ts
//     `messages` is the messages service's usage, tested in message-usage.test.ts.
//     readSystemPage({ db, fetch?, env? }) -> {
//       readAt: Date,                         // when the reading was made (the pinned clock)
//       database:
//         | { read: false }                   // no key, no answer, a bad answer, a slow answer
//         | { read: true,
//             hours: { used, limit: 100, status: "within-limit" | "runs-out-early",
//                      runsOutAt: Date | null,    // the instant the free hours run out
//                      runsOutOn: string | null,  // that day in the chapter's time zone, yyyy-MM-dd
//                      paidCost: number | null,   // dollars for the rest of the month, only when it runs out early
//                      resetsAt: Date },          // the end of Neon's monthly period
//             transfer: { usedBytes, limitBytes,
//                         status: "within-limit" | "runs-out-early" | "limit-reached",
//                         runsOutAt: Date | null } },  // by the hours' pace rule
//       backups: { read: false }
//         | { read: true, newestAt: Date | null, hoursAgo: number | null, overdue: boolean,
//             firstAt: Date | null },  // firstAt: the next scheduled run, only before any backup
//       timeZone: string,                     // the chapter's, or UTC when its settings can't be read
//       unrecordedFiles: number | null,       // files in R2 with no record, null when that can't be read
//       needsLook: { kind: "compute-runs-out" | "transfer-runs-out" | "transfer-used-up"
//                    | "backup-overdue" | "database-unreadable" }[],
//     Data on pace to run out is "transfer-runs-out"; with all 5 GB used it is
//     "transfer-used-up" instead, never both.
//     }
//     From a Gmail limit until an email goes through, `emails` also has
//     held: { kind, nextTry } (no key otherwise) and needsLook lists
//     "emails-held" in place of "emails-run-out". The hold is a rate_limit row
//     keyed "gmail-limit:<sending|project|speed>" whose last_request is when HQ
//     asks again, in milliseconds.
//     `fetch` and `env` default to the global fetch and process.env. Used hours
//     are compute_time_seconds / 3600; the pace rule and $0.106 per compute-hour
//     are the database-hours alert's; no pace is judged in a period's first 3
//     days; data transfer is measured against 5 GB (5e9 bytes).
//   server/system-access.ts
//     canSeeSystemPage(db, accountId) -> Promise<boolean>
//       true for the system admin account; true for an account whose member
//       has an admins row and a system_grants row; otherwise false.
//
// - The error tracker keeps a set number of errors a month and throws the rest
//   away, and HQ notes when that happens:
//   server/error-quota.ts
//     noteErrorsRefused(db) -> Promise<void>
//       records the clock's time as the last time an error was thrown away.
//   readSystemPage's result also has
//     errors: { read: true, refusedAt: Date | null } | { read: false }
//   and needsLook has { kind: "errors-refused" }, last in the list, unless the
//   last one noted is more than 31 days old: the month's number has started
//   again by then. The time is kept in the chapter_settings row
//   "errorsRefusedAt". When it can't be read, errors is { read: false } and
//   needsLook ends with { kind: "errors-unreadable" }.
//
// Dates: the chapter's time zone is America/Los_Angeles. Neon's period starts
// 2027-02-01T00:00:00Z (28 days). "Now" is pinned to 2027-02-11T00:00:00Z, ten
// days in, unless a test pins another.
import { afterEach, describe, expect, it } from "vitest";

import {
  ACCOUNT_SETTING,
  accountSetting,
  setAccess,
} from "../support/google-accounts.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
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
  for (const setting of Object.values(ACCOUNT_SETTING)) delete ENV[setting];
  while (open.length) await open.pop()!.close();
});

const PERIOD = "2027-02-01T00:00:00.000Z";
const NOW = "2027-02-11T00:00:00.000Z";
const HOUR = 3_600_000;
const ENV = {
  NEON_API_KEY: "neon-key-abc",
  NEON_PROJECT_ID: "proj-test-123",
} as Record<string, string>;

type Neon = { hours: number; bytes?: number; periodStart?: string };

function neonBody(n: Neon) {
  return {
    project: {
      compute_time_seconds: Math.round(n.hours * 3600),
      data_transfer_bytes: n.bytes ?? 0,
      consumption_period_start: n.periodStart ?? PERIOD,
    },
  };
}

type Call = { url: string; auth: string | null };

function fakeNeon(answer: (() => Promise<Response>) | Response | Error) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({
      url: String(url),
      auth: new Headers(init?.headers).get("authorization"),
    });
    if (answer instanceof Error) throw answer;
    if (typeof answer === "function") return answer();
    return answer.clone();
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const usage = (n: Neon) => fakeNeon(json(neonBody(n)));

async function world(at = NOW) {
  const clock = await load("@root/server/clock.ts");
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const page = await load("@root/server/system-page.ts");
  const t = await createTestDb();
  open.push(t);
  clock.pinClock(new Date(at));
  await t.db
    .insert(s.chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  return { ...t, s, clock, read: page.readSystemPage };
}

async function addBackup(
  w: Awaited<ReturnType<typeof world>>,
  hoursAgo: number,
) {
  await w.db.insert(w.s.backups).values({
    objectKey: `backup-${hoursAgo}.sql.gpg`,
    finishedAt: new Date(new Date(NOW).getTime() - hoursAgo * HOUR),
  });
}

describe("System page: the database meters", () => {
  it("Confirm the page reads Neon once, when it renders, with the project id and key, from NEON_API_URL when set", async () => {
    const w = await world();
    const neon = usage({ hours: 10 });
    await w.read({ db: w.db, fetch: neon.fetch, env: ENV });
    expect(neon.calls).toHaveLength(1);
    expect(neon.calls[0]!.url).toBe(
      "https://console.neon.tech/api/v2/projects/proj-test-123",
    );
    expect(neon.calls[0]!.auth).toBe("Bearer neon-key-abc");

    const fake = usage({ hours: 10 });
    await w.read({
      db: w.db,
      fetch: fake.fetch,
      env: { ...ENV, NEON_API_URL: "http://localhost:4999/api/v2" },
    });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.url).toBe(
      "http://localhost:4999/api/v2/projects/proj-test-123",
    );
  });

  it("Confirm hours used are compute seconds over 3600, out of 100, and data transfer is measured against 5 GB", async () => {
    const w = await world();
    const neon = fakeNeon(
      json({
        project: {
          compute_time_seconds: 256_680,
          data_transfer_bytes: 2_000_000_000,
          consumption_period_start: PERIOD,
        },
      }),
    );
    const page = await w.read({ db: w.db, fetch: neon.fetch, env: ENV });
    expect(page.readAt).toEqual(new Date(NOW));
    expect(page.database.read).toBe(true);
    expect(page.database.hours.used).toBeCloseTo(71.3, 5);
    expect(page.database.hours.limit).toBe(100);
    // 2 GB in 10 days reaches 5 GB after 25.
    expect(page.database.transfer).toEqual({
      usedBytes: 2_000_000_000,
      limitBytes: 5_000_000_000,
      status: "runs-out-early",
      runsOutAt: new Date("2027-02-26T00:00:00.000Z"),
    });
    expect(page.database.hours.resetsAt).toEqual(
      new Date("2027-03-01T00:00:00.000Z"),
    );
  });

  it("Confirm a month on pace to stay within 100 hours reads Within limit, with no run-out date and no cost", async () => {
    const w = await world();
    const page = await w.read({
      db: w.db,
      fetch: usage({ hours: 20 }).fetch,
      env: ENV,
    });
    const hours = page.database.hours;
    expect(hours.status).toBe("within-limit");
    expect(hours.runsOutAt).toBeNull();
    expect(hours.runsOutOn).toBeNull();
    expect(hours.paidCost).toBeNull();
    expect(page.needsLook).not.toContainEqual({ kind: "compute-runs-out" });
  });

  it("Confirm a month on pace to pass 100 hours reads Runs out early, with the run-out day in the chapter's time zone and the paid plan's cost for the rest of the month", async () => {
    const w = await world();
    // 40 hours in 10 of 28 days: 112 by the month's end, 100 reached on day 25.
    const page = await w.read({
      db: w.db,
      fetch: usage({ hours: 40 }).fetch,
      env: ENV,
    });
    const hours = page.database.hours;
    expect(hours.status).toBe("runs-out-early");
    expect(hours.runsOutAt).toEqual(new Date("2027-02-26T00:00:00.000Z"));
    // Midnight UTC is still the 25th in Los Angeles.
    expect(hours.runsOutOn).toBe("2027-02-25");
    // (112 - 40) hours at $0.106 an hour.
    expect(hours.paidCost).toBeCloseTo(7.63, 2);
    expect(page.needsLook).toContainEqual({ kind: "compute-runs-out" });
  });

  it("Confirm no pace is judged in the first 3 days of the period, however many hours are used", async () => {
    const w = await world("2027-02-03T12:00:00.000Z");
    const page = await w.read({
      db: w.db,
      fetch: usage({ hours: 30 }).fetch,
      env: ENV,
    });
    expect(page.database.hours.status).toBe("within-limit");
    expect(page.database.hours.runsOutAt).toBeNull();
    expect(page.needsLook).not.toContainEqual({ kind: "compute-runs-out" });
  });
});

describe("System page: Neon can't be read", () => {
  const cases: [string, () => ReturnType<typeof fakeNeon>, object?][] = [
    ["Neon answers 500", () => fakeNeon(json({ message: "down" }, 500))],
    ["Neon answers 401", () => fakeNeon(json({ message: "bad key" }, 401))],
    ["the request fails", () => fakeNeon(new TypeError("fetch failed"))],
    [
      "Neon answers with something that isn't JSON",
      () => fakeNeon(new Response("<html>oops</html>", { status: 200 })),
    ],
    ["Neon's answer has no project", () => fakeNeon(json({ hello: "world" }))],
    [
      "Neon's hours are not a number",
      () =>
        fakeNeon(
          json({
            project: {
              compute_time_seconds: "lots",
              data_transfer_bytes: 0,
              consumption_period_start: PERIOD,
            },
          }),
        ),
    ],
  ];

  for (const [name, make] of cases) {
    it(`Confirm that when ${name}, the database reads as couldn't read, the other parts still read, and the summary flags it`, async () => {
      const w = await world();
      await addBackup(w, 30);
      const page = await w.read({ db: w.db, fetch: make().fetch, env: ENV });
      expect(page.database).toEqual({ read: false });
      expect(page.backups.overdue).toBe(false);
      expect(page.backups.hoursAgo).toBe(30);
      expect(page.needsLook).toEqual([{ kind: "database-unreadable" }]);
    });
  }

  it("Confirm an unset Neon key or project id reads as couldn't read without calling Neon", async () => {
    const w = await world();
    for (const env of [
      {},
      { NEON_API_KEY: "neon-key-abc" },
      { NEON_PROJECT_ID: "proj-test-123" },
    ]) {
      const neon = usage({ hours: 10 });
      const page = await w.read({ db: w.db, fetch: neon.fetch, env });
      expect(page.database).toEqual({ read: false });
      expect(neon.calls).toHaveLength(0);
    }
  });

  it("Confirm a Neon that never answers reads as couldn't read within a few seconds, not a hung page", async () => {
    const w = await world();
    const hang = fakeNeon(
      () =>
        new Promise<Response>(() => {
          /* never settles; the build must give up on its own */
        }),
    );
    const started = Date.now();
    const page = await Promise.race([
      w.read({ db: w.db, fetch: hang.fetch, env: ENV }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("the page waited on Neon")), 25_000),
      ),
    ]);
    expect((page as { database: unknown }).database).toEqual({ read: false });
    expect(Date.now() - started).toBeLessThan(25_000);
  }, 30_000);
});

describe("System page: backups", () => {
  it("Confirm a backup 30 hours old is not overdue and reports when it finished", async () => {
    const w = await world();
    await addBackup(w, 30);
    const { backups, needsLook } = await w.read({
      db: w.db,
      fetch: usage({ hours: 5 }).fetch,
      env: ENV,
    });
    expect(backups.newestAt).toEqual(
      new Date(new Date(NOW).getTime() - 30 * HOUR),
    );
    expect(backups.hoursAgo).toBe(30);
    expect(backups.overdue).toBe(false);
    expect(needsLook).toEqual([]);
  });

  it("Confirm the newest backup is the one reported", async () => {
    const w = await world();
    await addBackup(w, 100);
    await addBackup(w, 20);
    await addBackup(w, 70);
    const { backups } = await w.read({
      db: w.db,
      fetch: usage({ hours: 5 }).fetch,
      env: ENV,
    });
    expect(backups.hoursAgo).toBe(20);
  });

  it("Confirm a backup exactly 48 hours old is not overdue but one a little over is, with the hours shown", async () => {
    const w = await world();
    await addBackup(w, 48);
    const fine = await w.read({
      db: w.db,
      fetch: usage({ hours: 5 }).fetch,
      env: ENV,
    });
    expect(fine.backups.overdue).toBe(false);

    const late = await world();
    await addBackup(late, 52);
    const { backups, needsLook } = await late.read({
      db: late.db,
      fetch: usage({ hours: 5 }).fetch,
      env: ENV,
    });
    expect(backups.overdue).toBe(true);
    expect(backups.hoursAgo).toBe(52);
    expect(needsLook).toEqual([{ kind: "backup-overdue" }]);
  });

  it("Confirm before the first backup, the normal state before launch, reads as not overdue with no date, shows when the first one runs, and doesn't throw", async () => {
    const w = await world();
    const { backups, needsLook } = await w.read({
      db: w.db,
      fetch: usage({ hours: 5 }).fetch,
      env: ENV,
    });
    expect(backups).toEqual({
      read: true,
      newestAt: null,
      hoursAgo: null,
      overdue: false,
      firstAt: expect.any(Date),
    });
    expect(backups.firstAt.getTime()).toBeGreaterThan(new Date(NOW).getTime());
    expect(needsLook).toEqual([]);
  });
});

// --- who may see it -----------------------------------------------------------

async function people() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const access = await load("@root/server/system-access.ts");
  const t = await createTestDb();
  open.push(t);
  const { db, client } = t;

  async function member(
    key: string,
    opts: { admin?: boolean; grant?: boolean | string } = {},
  ) {
    await db.insert(s.accounts).values({
      id: `acct-${key}`,
      name: key,
      email: `${key}@example.test`,
      emailVerified: true,
    });
    const [row] = await db
      .insert(s.members)
      .values({
        firstName: key,
        lastName: "Test",
        email: `${key}@example.test`,
        accountId: `acct-${key}`,
      })
      .returning({ id: s.members.id });
    const id = row!.id as string;
    if (opts.admin) await db.insert(s.admins).values({ memberId: id });
    if (opts.grant) {
      await client.query(
        `insert into system_grants (member_id, permission) values ($1, $2)`,
        [
          id,
          typeof opts.grant === "string" ? opts.grant : "see-the-system-page",
        ],
      );
    }
    return { id, accountId: `acct-${key}` };
  }
  const can = (accountId: string): Promise<boolean> =>
    access.canSeeSystemPage(db, accountId);
  return { ...t, s, member, can };
}

describe("System page: who can see it", () => {
  it("Confirm a granted admin can see the page", async () => {
    const p = await people();
    const granted = await p.member("granted", { admin: true, grant: true });
    expect(await p.can(granted.accountId)).toBe(true);
  });

  it("Confirm an admin without the grant, a granted member who isn't an admin, and a plain member are all refused", async () => {
    const p = await people();
    const ungranted = await p.member("ungranted", { admin: true });
    const notAdmin = await p.member("notadmin", { grant: true });
    const plain = await p.member("plain");
    expect(await p.can(ungranted.accountId)).toBe(false);
    expect(await p.can(notAdmin.accountId)).toBe(false);
    expect(await p.can(plain.accountId)).toBe(false);
    expect(await p.can("acct-nobody")).toBe(false);
  });

  it("Confirm a grant under another permission name doesn't open the page", async () => {
    const p = await people();
    const other = await p.member("other", {
      admin: true,
      grant: "change-feature-switches",
    });
    expect(await p.can(other.accountId)).toBe(false);
  });

  it("Confirm removing someone's admin row hides the page from them even though the grant row remains", async () => {
    const p = await people();
    const m = await p.member("demoted", { admin: true, grant: true });
    expect(await p.can(m.accountId)).toBe(true);
    await p.client.query(`delete from admins where member_id = $1`, [m.id]);
    const left = await p.client.query(
      `select count(*)::int as n from system_grants where member_id = $1`,
      [m.id],
    );
    expect(left.rows[0]!.n).toBe(1);
    expect(await p.can(m.accountId)).toBe(false);
  });

  it("Confirm system_grants holds one row per member and permission, and is not one of the permissions on the Permissions page", async () => {
    const p = await people();
    const m = await p.member("once", { admin: true, grant: true });
    await expect(
      p.client.query(
        `insert into system_grants (member_id, permission) values ($1, 'see-the-system-page')`,
        [m.id],
      ),
    ).rejects.toThrow();
    const cols = await p.client.query(
      `select column_name from information_schema.columns where table_name = 'system_grants' order by column_name`,
    );
    expect(
      cols.rows.map((r: { column_name: string }) => r.column_name),
    ).toEqual(["granted_at", "member_id", "permission"]);
    const list = await load("@root/server/permissions/list.ts");
    expect(list.PERMISSIONS.map((x: { name: string }) => x.name)).not.toContain(
      "see-the-system-page",
    );
  });
});

// --- email, background jobs, file storage and Google -------------------------
//
// Assumptions the build must meet, added to readSystemPage's result:
//   emails:  { read: false }
//            | { read: true, used, limit: 2000,
//                status: "within-limit" | "runs-out-early" | "limit-reached",
//                runsOutAt: Date | null }
//   jobs:    { read: false }
//            | { read: true, used, limit: 1000, status, runsOutAt: Date | null,
//                resetsAt: Date }            // the next midnight UTC
//   storage: { read: false }
//            | { read: true, usedBytes, limitBytes: 10_000_000_000,
//                status: "within-limit" | "near-limit" }
//   google:  { read: false }
//            | { read: true,
//                accounts: what loadGoogleStatus returns (sending, calendar, files),
//                waiting: { emails, calendarChanges, oldestAt: Date | null } }
//   needsLook kinds, in the boxes' order: compute-runs-out | database-unreadable,
//     emails-run-out | emails-unreadable, jobs-run-out | jobs-unreadable,
//     storage-near-limit | storage-unreadable,
//     sending-disconnected, calendar-disconnected, files-disconnected, each
//     "...-wrong-account" instead when connected as another address than the
//     chapter set | google-unreadable,
//     backup-overdue | backups-unreadable. "time-zone-unreadable" comes first of all.
// Already at a limit, runsOutAt is the moment of reading.
// server/system-page.ts also exports storageFigures(usedBytes), the storage
// meter's figures, such as "840 MB of 10 GB". Jobs are the day's row in
// job_calls (UTC day, one per call QStash makes to HQ, retries included).

type World = Awaited<ReturnType<typeof world>>;

// Emails: the chapter's day starts 08:00Z; 20:00Z is noon, twelve hours in.
const NOON = "2027-02-10T20:00:00.000Z";
// Jobs: QStash's day is UTC, so 12:00Z is twelve hours in.
const UTC_NOON = "2027-02-10T12:00:00.000Z";

async function readAll(w: World) {
  return w.read({ db: w.db, fetch: usage({ hours: 5 }).fetch, env: ENV });
}

/** `calls` counted on the UTC day `day`. */
async function called(w: World, calls: number, day = "2027-02-10") {
  await w.client.query(`insert into job_calls (day, calls) values ($1, $2)`, [
    day,
    calls,
  ]);
}

/** A world with a fresh backup, so the summary holds only what a test causes. */
async function quiet(at = NOON) {
  const w = await world(at);
  await w.db
    .insert(w.s.backups)
    .values({ objectKey: "b.sql.gpg", finishedAt: new Date(at) });
  return w;
}

/** A backup 72 hours before NOON, the only one: overdue from then. */
async function oldBackup(w: World) {
  await w.db.insert(w.s.backups).values({
    objectKey: "old.sql.gpg",
    finishedAt: new Date(Date.parse(NOON) - 72 * HOUR),
  });
}

async function sent(w: World, n: number, at: string) {
  await w.client.query(
    `insert into email_sends (job_key, address, kind, sent_at)
     select $3, 'p' || i || '@example.test', 'test', $2::timestamptz
     from generate_series(1, $1::int) i`,
    [n, at, `job-${at}`],
  );
}

async function files(
  w: World,
  sizes: number[],
  state: { confirmed?: boolean; deleted?: boolean } = {},
) {
  for (const size of sizes)
    await w.client.query(
      `insert into stored_files (key, bucket, kind, size, content_type, confirmed_at, deleted_at, delete_reason, belongs_to_type, belongs_to_id)
       values (gen_random_uuid()::text, 'b', 'k', $1, 'image/png', $2, $3, $4, 't', 'i')`,
      [
        size,
        state.confirmed === false ? null : NOON,
        state.deleted ? NOON : null,
        state.deleted ? "test" : null,
      ],
    );
}

const near = (actual: Date, iso: string) =>
  expect(Math.abs(actual.getTime() - Date.parse(iso))).toBeLessThan(60_000);

describe("System page: email", () => {
  it("Confirm emails are counted since midnight in the chapter's time zone, out of 2,000", async () => {
    const w = await quiet();
    await sent(w, 7, "2027-02-10T07:59:00.000Z"); // yesterday, 11:59 PM
    await sent(w, 120, "2027-02-10T08:01:00.000Z");
    const page = await readAll(w);
    expect(page.emails).toEqual({
      read: true,
      used: 120,
      limit: 2000,
      status: "within-limit",
      runsOutAt: null,
    });
    expect(page.needsLook).toEqual([]);
  });

  it("Confirm emails on pace to pass 2,000 before midnight read Runs out early, with when", async () => {
    const w = await quiet();
    await sent(w, 1200, "2027-02-10T09:00:00.000Z");
    const page = await readAll(w);
    expect(page.emails.status).toBe("runs-out-early");
    near(page.emails.runsOutAt, "2027-02-11T04:00:00.000Z"); // 8 PM
    expect(page.needsLook).toEqual([{ kind: "emails-run-out" }]);
  });

  it("Confirm no email pace is judged in the day's first 3 hours, unless the limit is already reached", async () => {
    const at = "2027-02-10T10:00:00.000Z"; // 2 AM
    const under = await quiet(at);
    await sent(under, 1000, "2027-02-10T09:00:00.000Z");
    expect((await readAll(under)).emails.status).toBe("within-limit");

    const full = await quiet(at);
    await sent(full, 2000, "2027-02-10T09:00:00.000Z");
    const page = await readAll(full);
    expect(page.emails.status).toBe("limit-reached");
    expect(page.needsLook).toEqual([{ kind: "emails-run-out" }]);
  });

  it("Confirm while Gmail takes no more email the reading says until when, and the summary lists the pause in place of running out, until an email goes through", async () => {
    const w = await quiet();
    await sent(w, 2000, "2027-02-10T09:00:00.000Z");
    const nextTry = new Date("2027-02-10T23:15:00.000Z");
    await w.client.query(
      `insert into rate_limit (id, key, count, last_request)
       values ('held', 'gmail-limit:sending', 1, $1)`,
      [nextTry.getTime()],
    );

    const during = await readAll(w);
    expect(during.emails.held).toEqual({ kind: "sending", nextTry });
    expect(during.needsLook).toEqual([{ kind: "emails-held" }]);

    // The time to try has passed and Gmail hasn't answered: still held.
    w.clock.pinClock(new Date("2027-02-10T23:16:00.000Z"));
    const due = await readAll(w);
    expect(due.emails.held).toEqual({ kind: "sending", nextTry });
    expect(due.needsLook).toEqual([{ kind: "emails-held" }]);

    // One went through, which takes the hold away.
    await w.client.query(
      "delete from rate_limit where key = 'gmail-limit:sending'",
    );
    const after = await readAll(w);
    expect(after.emails).not.toHaveProperty("held");
    expect(after.needsLook).toEqual([{ kind: "emails-run-out" }]);
  });
});

describe("System page: background jobs", () => {
  it("Confirm jobs run today are QStash's calls counted since midnight UTC, out of 1,000, without yesterday's", async () => {
    const w = await quiet(UTC_NOON);
    await called(w, 900, "2027-02-09");
    await called(w, 120);
    const page = await readAll(w);
    expect(page.jobs).toEqual({
      read: true,
      used: 120,
      limit: 1000,
      status: "within-limit",
      runsOutAt: null,
      resetsAt: new Date("2027-02-11T00:00:00.000Z"),
    });
    expect(page.needsLook).toEqual([]);
  });

  it("Confirm a day with no calls yet reads as no jobs run", async () => {
    const w = await quiet(UTC_NOON);
    await called(w, 900, "2027-02-09");
    const page = await readAll(w);
    expect(page.jobs).toMatchObject({ read: true, used: 0 });
  });

  it("Confirm jobs on pace to pass 1,000 before the day resets read Runs out early, with when", async () => {
    const w = await quiet(UTC_NOON);
    await called(w, 600);
    const page = await readAll(w);
    expect(page.jobs.status).toBe("runs-out-early");
    near(page.jobs.runsOutAt, "2027-02-10T20:00:00.000Z");
    expect(page.needsLook).toEqual([{ kind: "jobs-run-out" }]);
  });

  it("Confirm no job pace is judged in the first 3 hours after midnight UTC, unless the limit is already reached", async () => {
    const at = "2027-02-10T02:00:00.000Z";
    const under = await quiet(at);
    await called(under, 500);
    expect((await readAll(under)).jobs.status).toBe("within-limit");

    const full = await quiet(at);
    await called(full, 1000);
    expect((await readAll(full)).jobs.status).toBe("limit-reached");
  });
});

describe("System page: file storage", () => {
  it("Confirm only confirmed files that aren't deleted count against 10 GB", async () => {
    const w = await quiet();
    await files(w, [900_000_000, 500_000_000]);
    await files(w, [2_000_000_000], { confirmed: false });
    await files(w, [2_000_000_000], { deleted: true });
    const page = await readAll(w);
    expect(page.storage).toEqual({
      read: true,
      usedBytes: 1_400_000_000,
      limitBytes: 10_000_000_000,
      status: "within-limit",
    });
  });

  it("Confirm storage is Near the limit from 80% and not before", async () => {
    const w = await quiet();
    await files(w, [2e9, 2e9, 2e9, 1_999_999_999]);
    expect((await readAll(w)).storage.status).toBe("within-limit");
    await files(w, [1]);
    const page = await readAll(w);
    expect(page.storage.status).toBe("near-limit");
    expect(page.needsLook).toEqual([{ kind: "storage-near-limit" }]);
  });

  it("Confirm sizes under 1 GB show in MB and under 1 MB in KB, never as 0.00 GB", async () => {
    const { storageFigures } = await load("@root/server/system-page.ts");
    expect(storageFigures(1_400_000_000)).toBe("1.4 of 10 GB");
    expect(storageFigures(840_000_000)).toBe("840 MB of 10 GB");
    expect(storageFigures(5_000)).toBe("5 KB of 10 GB");
  });
});

/** An outbox row, held for `account` unless another error or a done time is given. */
async function held(
  w: World,
  account: "sending" | "calendar",
  createdAt: string,
  opts: { done?: boolean; error?: string } = {},
) {
  await w.db.insert(w.s.outbox).values({
    key: `k-${Math.random()}`,
    kind: "work",
    payload: {},
    lastError: opts.error ?? `HQ's ${account} Google account needs connecting.`,
    createdAt: new Date(createdAt),
    doneAt: opts.done ? new Date(NOON) : null,
  });
}

async function connect(
  w: World,
  account: "sending" | "calendar" | "files",
  brokenAt: string | null,
) {
  Object.assign(
    ENV,
    accountSetting(account, `${account}@example.test`, `refresh-${account}`),
  );
  await setAccess(
    w.db,
    account,
    brokenAt ? { brokenAt: new Date(brokenAt) } : {},
    ENV,
  );
}

describe("System page: HQ's Google accounts", () => {
  it("Confirm an account that isn't set up, or whose setting isn't a value the command gave, reads so and needs no look while nothing waits for it", async () => {
    const w = await quiet();
    ENV.GOOGLE_SENDING_ACCOUNT = "notifications@example.test";
    ENV.GOOGLE_CALENDAR_ACCOUNT = ":a-token-with-no-address";
    const page = await readAll(w);
    for (const account of ["sending", "calendar", "files"] as const)
      expect(page.google.accounts[account].state, account).toBe("never");
    expect(page.needsLook).toEqual([]);
  });

  it("Confirm an account that isn't set up is listed as needing a look once work waits for it, the sending account before the calendar one", async () => {
    const w = await quiet();
    await held(w, "calendar", "2027-02-09T04:00:00.000Z");
    expect((await readAll(w)).needsLook).toEqual([
      { kind: "calendar-not-set-up" },
    ]);
    await held(w, "sending", "2027-02-09T03:00:00.000Z");
    const page = await readAll(w);
    expect(page.google.accounts.sending.state).toBe("never");
    expect(page.google.accounts.calendar.state).toBe("never");
    expect(page.needsLook).toEqual([
      { kind: "sending-not-set-up" },
      { kind: "calendar-not-set-up" },
    ]);
  });

  it("Confirm accounts never connected or working read so, with nothing waiting and nothing to look at", async () => {
    const w = await quiet();
    await connect(w, "calendar", null);
    const page = await readAll(w);
    expect(page.google.accounts.sending.state).toBe("never");
    expect(page.google.accounts.calendar.state).toBe("connected");
    expect(page.google.waiting).toEqual({
      emails: 0,
      calendarChanges: 0,
      oldestAt: null,
    });
    expect(page.needsLook).toEqual([]);
  });

  it("Confirm work held while an account couldn't be used is counted once it works again, until it's sent, with nothing to look at", async () => {
    const w = await quiet();
    await connect(w, "calendar", null);
    await held(w, "calendar", "2027-02-01T00:00:00.000Z");
    // Held for longer, but sent since.
    await held(w, "calendar", "2027-01-15T00:00:00.000Z", { done: true });
    const page = await readAll(w);
    expect(page.google.accounts.calendar.state).toBe("connected");
    expect(page.google.waiting).toEqual({
      emails: 0,
      calendarChanges: 1,
      oldestAt: new Date("2027-02-01T00:00:00.000Z"),
    });
    expect(page.needsLook).toEqual([]);
  });

  it("Confirm broken accounts report when access ended and count the emails and calendar changes held, with the oldest", async () => {
    const w = await quiet();
    await connect(w, "sending", "2027-02-09T00:00:00.000Z");
    await connect(w, "calendar", "2027-02-09T01:00:00.000Z");
    await held(w, "sending", "2027-02-09T05:00:00.000Z");
    await held(w, "sending", "2027-02-09T03:00:00.000Z");
    await held(w, "calendar", "2027-02-09T04:00:00.000Z");
    await held(w, "sending", "2027-02-01T00:00:00.000Z", { done: true });
    await held(w, "sending", "2027-02-01T00:00:00.000Z", { error: "500" });
    const page = await readAll(w);
    expect(page.google.accounts.sending.state).toBe("broken");
    expect(page.google.accounts.sending.brokenAt).toEqual(
      new Date("2027-02-09T00:00:00.000Z"),
    );
    expect(page.google.waiting).toEqual({
      emails: 2,
      calendarChanges: 1,
      oldestAt: new Date("2027-02-09T03:00:00.000Z"),
    });
    expect(page.needsLook).toEqual([
      { kind: "sending-disconnected" },
      { kind: "calendar-disconnected" },
    ]);
  });
});

describe("System page: the files account", () => {
  it("Confirm a files account Google cut off is listed as needing a look, after the calendar account, with nothing of its own waiting to go out", async () => {
    const w = await quiet();
    await connect(w, "calendar", "2027-02-09T00:00:00.000Z");
    await connect(w, "files", "2027-02-09T01:00:00.000Z");
    const page = await readAll(w);
    expect(page.google.accounts.files?.state).toBe("broken");
    expect(page.needsLook).toEqual([
      { kind: "calendar-disconnected" },
      { kind: "files-disconnected" },
    ]);
    expect(page.google.waiting).toEqual({
      emails: 0,
      calendarChanges: 0,
      oldestAt: null,
    });
  });
});

describe("System page: each reading fails on its own", () => {
  const READINGS = [
    "database",
    "emails",
    "jobs",
    "storage",
    "google",
    "backups",
  ] as const;
  for (const [part, table] of [
    ["emails", "email_sends"],
    ["jobs", "job_calls"],
    ["storage", "stored_files"],
    ["google", "google_access"],
    ["backups", "backups"],
  ] as const) {
    it(`Confirm that when the ${part} reading fails, it says couldn't read and the other readings still show`, async () => {
      const w = await quiet();
      // Nothing noted about an account is read until one is set up.
      if (part === "google")
        Object.assign(
          ENV,
          accountSetting("sending", "sending@example.test", "refresh-sending"),
        );
      await w.client.query(`alter table ${table} rename to ${table}_gone`);
      const page = await readAll(w);
      expect(page[part]).toEqual({ read: false });
      for (const other of READINGS)
        if (other !== part) expect(page[other]?.read, other).toBe(true);
      expect(page.needsLook).toEqual([{ kind: `${part}-unreadable` }]);
    });
  }

  it("Confirm that when the chapter's settings can't be read, the page still shows what doesn't need them, says its times are in UTC, and doesn't count a day's emails from the wrong midnight", async () => {
    const w = await quiet();
    await w.client.query(
      "alter table chapter_settings rename to chapter_settings_gone",
    );
    const page = await readAll(w);
    expect(page.timeZone).toBe("UTC");
    // HQ's Google accounts come from the server's settings, not the chapter's.
    for (const part of ["database", "jobs", "google", "backups"])
      expect(page[part]?.read, part).toBe(true);
    expect(page.emails).toEqual({ read: false });
    // Messages' files count as storage, and their size is among the settings.
    expect(page.storage).toEqual({ read: false });
    expect(page.needsLook).toEqual([
      { kind: "time-zone-unreadable" },
      { kind: "emails-unreadable" },
      { kind: "storage-unreadable" },
      { kind: "errors-unreadable" },
    ]);
  });

  it("Confirm that when the list of files HQ has no record of can't be read, the storage meter still shows", async () => {
    const w = await quiet();
    expect((await readAll(w)).unrecordedFiles).toBe(0);
    await w.client.query(
      "alter table unrecorded_files rename to unrecorded_files_gone",
    );
    const page = await readAll(w);
    expect(page.unrecordedFiles).toBeNull();
    for (const part of READINGS) expect(page[part]?.read, part).toBe(true);
    expect(page.needsLook).toEqual([]);
  });

  it("Confirm the summary lists everything that needs a look in the boxes' order", async () => {
    const w = await world(NOON);
    await oldBackup(w); // the only backup is over 48 hours old, so that is overdue
    await sent(w, 2000, "2027-02-10T09:00:00.000Z");
    await called(w, 1000);
    await files(w, [2e9, 2e9, 2e9, 2e9, 6e8]);
    await connect(w, "sending", "2027-02-09T00:00:00.000Z");
    const page = await readAll(w);
    expect(page.needsLook.map((n: { kind: string }) => n.kind)).toEqual([
      "emails-run-out",
      "jobs-run-out",
      "storage-near-limit",
      "sending-disconnected",
      "backup-overdue",
    ]);
  });
});

describe("System page: errors thrown away", () => {
  const DAY = 24 * HOUR;
  const daysBefore = (days: number) => new Date(Date.parse(NOON) - days * DAY);

  /** Notes a thrown-away error as of `at`, then puts the clock back to noon. */
  async function refused(w: World, at: Date) {
    const { noteErrorsRefused } = await load("@root/server/error-quota.ts");
    w.clock.pinClock(at);
    await noteErrorsRefused(w.db);
    w.clock.pinClock(new Date(NOON));
  }

  it("Confirm that with no error ever thrown away, there is no time to show and nothing to look at", async () => {
    const w = await quiet();
    const page = await readAll(w);
    expect(page.errors).toEqual({ read: true, refusedAt: null });
    expect(page.needsLook).toEqual([]);
  });

  it("Confirm an error thrown away ten days ago shows when, and needs a look", async () => {
    const w = await quiet();
    await refused(w, daysBefore(10));
    const page = await readAll(w);
    expect(page.errors).toEqual({ read: true, refusedAt: daysBefore(10) });
    expect(page.needsLook).toEqual([{ kind: "errors-refused" }]);
  });

  it("Confirm another error thrown away later moves the time to the later one", async () => {
    const w = await quiet();
    await refused(w, daysBefore(10));
    await refused(w, daysBefore(2));
    const page = await readAll(w);
    expect(page.errors).toEqual({ read: true, refusedAt: daysBefore(2) });
    expect(page.needsLook).toEqual([{ kind: "errors-refused" }]);
  });

  it("Confirm an error thrown away still needs a look 30 days later, and no longer after more than 31", async () => {
    const recent = await quiet();
    await refused(recent, daysBefore(30));
    expect((await readAll(recent)).needsLook).toEqual([
      { kind: "errors-refused" },
    ]);

    const old = await quiet();
    await refused(old, daysBefore(32));
    const page = await readAll(old);
    expect(page.errors.read).toBe(true);
    expect(page.needsLook).toEqual([]);
  });

  it("Confirm errors thrown away are listed last among what needs a look", async () => {
    const w = await world(NOON);
    await oldBackup(w); // the only backup is over 48 hours old, so that is overdue
    await files(w, [2e9, 2e9, 2e9, 2e9, 6e8]);
    await refused(w, daysBefore(1));
    const page = await readAll(w);
    expect(page.needsLook).toEqual([
      { kind: "storage-near-limit" },
      { kind: "backup-overdue" },
      { kind: "errors-refused" },
    ]);
  });
});

describe("System page: data transfer", () => {
  async function readData(bytes: number, at = NOW) {
    const w = await quiet(at);
    return w.read({
      db: w.db,
      fetch: usage({ hours: 5, bytes }).fetch,
      env: ENV,
    });
  }

  it("Confirm data on pace to pass 5 GB reads Runs out early, with when, and needs a look", async () => {
    // 2 GB in 10 of 28 days: 5 GB is reached on day 25.
    const page = await readData(2_000_000_000);
    expect(page.database.transfer.status).toBe("runs-out-early");
    expect(page.database.transfer.runsOutAt).toEqual(
      new Date("2027-02-26T00:00:00.000Z"),
    );
    expect(page.needsLook).toEqual([{ kind: "transfer-runs-out" }]);
  });

  it("Confirm data on pace to stay within 5 GB reads Within limit and needs no look", async () => {
    const page = await readData(1_000_000_000);
    expect(page.database.transfer.status).toBe("within-limit");
    expect(page.database.transfer.runsOutAt).toBeNull();
    expect(page.needsLook).toEqual([]);
  });

  it("Confirm all 5 GB used is listed as used up, not as running out too", async () => {
    const page = await readData(5_000_000_000);
    expect(page.database.transfer.status).toBe("limit-reached");
    expect(page.needsLook).toEqual([{ kind: "transfer-used-up" }]);
  });

  it("Confirm no data pace is judged in the first 3 days of the period", async () => {
    const page = await readData(2_000_000_000, "2027-02-03T12:00:00.000Z");
    expect(page.database.transfer.status).toBe("within-limit");
    expect(page.database.transfer.runsOutAt).toBeNull();
    expect(page.needsLook).toEqual([]);
  });
});

describe("System page: the note about errors thrown away can't be read", () => {
  it("Confirm that it says couldn't read, the other readings still show, and it is flagged", async () => {
    const w = await quiet();
    await w.db
      .insert(w.s.chapterSettings)
      .values({ name: "errorsRefusedAt", value: "not a time" });
    const page = await readAll(w);
    expect(page.errors).toEqual({ read: false });
    for (const part of [
      "database",
      "emails",
      "jobs",
      "storage",
      "google",
      "backups",
    ])
      expect(page[part]?.read, part).toBe(true);
    expect(page.needsLook).toEqual([{ kind: "errors-unreadable" }]);
  });
});
