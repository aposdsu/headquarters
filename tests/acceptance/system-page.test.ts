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
//             transfer: { usedBytes, limitBytes } },
//       backups: { newestAt: Date | null, hoursAgo: number | null, overdue: boolean },
//       needsLook: { kind: "compute-runs-out" | "backup-overdue" | "database-unreadable" }[],
//     }
//     `fetch` and `env` default to the global fetch and process.env. Used hours
//     are compute_time_seconds / 3600; the pace rule and $0.106 per compute-hour
//     are the database-hours alert's; no pace is judged in a period's first 3
//     days; data transfer is measured against 5 GB (5e9 bytes).
//   server/system-access.ts
//     canSeeSystemPage(db, accountId) -> Promise<boolean>
//       true for the system admin account; true for an account whose member
//       has an admins row and a system_grants row; otherwise false.
//
// Dates: the chapter's time zone is America/Los_Angeles. Neon's period starts
// 2027-02-01T00:00:00Z (28 days). "Now" is pinned to 2027-02-11T00:00:00Z, ten
// days in, unless a test pins another.
import { afterEach, describe, expect, it } from "vitest";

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
  while (open.length) await open.pop()!.close();
});

const PERIOD = "2027-02-01T00:00:00.000Z";
const NOW = "2027-02-11T00:00:00.000Z";
const HOUR = 3_600_000;
const ENV = { NEON_API_KEY: "neon-key-abc", NEON_PROJECT_ID: "proj-test-123" };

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
    expect(page.database.transfer).toEqual({
      usedBytes: 2_000_000_000,
      limitBytes: 5_000_000_000,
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

  it("Confirm no backup at all, the normal state before launch, reads as overdue with no date and doesn't throw", async () => {
    const w = await world();
    const { backups, needsLook } = await w.read({
      db: w.db,
      fetch: usage({ hours: 5 }).fetch,
      env: ENV,
    });
    expect(backups).toEqual({ newestAt: null, hoursAgo: null, overdue: true });
    expect(needsLook).toEqual([{ kind: "backup-overdue" }]);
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
  it("Confirm the system admin login can see the page, and a granted admin can", async () => {
    const p = await people();
    await p.db.insert(p.s.accounts).values({
      id: "acct-system",
      name: "System",
      email: "system@example.test",
      emailVerified: true,
      isSystemAdmin: true,
    });
    expect(await p.can("acct-system")).toBe(true);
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
