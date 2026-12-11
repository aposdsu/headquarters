// Acceptance tests for ticket #113: connecting Google Calendar and seeing your
// own events, the server side (Vitest, PGlite). The screens are in
// 113-google-calendar.spec.ts and 113-google-calendar.switches-off.spec.ts.
//
// The interface these tests build to (set by the ticket's hand-off):
//   server/google/member-calendar.ts  CALENDAR_SCOPES, loadOwnEvents(db, memberId, {from, to}, deps)
//        -> not-connected | ok {calendars, events} | failed | access-ended
//   server/actions/google-calendar.ts setGoogleCalendarShown(db, actor, {calendarId, shown}),
//        disconnectGoogleCalendar(db, actor, {}) (queues one "google-calendar-revoke" outbox row)
//   server/jobs/handlers.ts           handlers["google-calendar-revoke"]
// A connected member is a Better Auth `account` row (provider "google-calendar")
// with its tokens encrypted by Better Auth.
import { symmetricEncrypt } from "better-auth/crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  createFakeGoogleCalendar,
  type FakeCalendar,
} from "./113-fake-google-calendar";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  client: {
    query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
  };
  close: () => Promise<void>;
};

const SECRET = "test-secret-for-113-0123456789abcdef0123456789";
const ADDRESS = "alex.kim@example.com";
const REFRESH = "fake-refresh-token-113";
const SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];
const RANGE = {
  from: new Date("2027-02-01T00:00:00Z"),
  to: new Date("2027-03-01T00:00:00Z"),
};
const CALENDARS: FakeCalendar[] = [
  {
    id: ADDRESS,
    name: "Personal",
    events: [
      {
        title: "Dentist",
        start: "2027-02-12T18:00:00Z",
        end: "2027-02-12T19:00:00Z",
      },
      { title: "Birthday", start: "2027-02-03", end: "2027-02-04" },
    ],
  },
  {
    id: "cs-classes@group.calendar.google.com",
    name: "CS classes",
    events: [
      {
        title: "CS 210 lab",
        start: "2027-02-08T20:00:00Z",
        end: "2027-02-08T22:00:00Z",
      },
    ],
  },
];

const open: Opened[] = [];
const realFetch = globalThis.fetch;
const realSecret = process.env.BETTER_AUTH_SECRET;
afterEach(async () => {
  globalThis.fetch = realFetch;
  if (realSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
  else process.env.BETTER_AUTH_SECRET = realSecret;
  while (open.length) await open.pop()!.close();
});

async function world(options: { switchState?: "off" } = {}) {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  if (options.switchState)
    await db
      .insert(s.featureSwitches)
      .values({ name: "calendar-reading", state: options.switchState });

  const makeMember = async (n: number) => {
    const userId = `user-${n}`;
    await db.insert(s.accounts).values({
      id: userId,
      name: `Alex ${n}`,
      email: `alex${n}@example.test`,
    });
    const [m] = await db
      .insert(s.members)
      .values({
        firstName: "Alex",
        lastName: `Kim${n}`,
        email: `alex${n}@example.test`,
        accountId: userId,
      })
      .returning();
    return { memberId: m.id as string, userId };
  };

  const connect = async (userId: string, address = ADDRESS) => {
    const accessToken = await symmetricEncrypt({
      key: SECRET,
      data: "stale-access",
    });
    const refreshToken = await symmetricEncrypt({ key: SECRET, data: REFRESH });
    await db.insert(s.signInMethods).values({
      id: `account-${userId}-${Math.random()}`,
      accountId: address,
      providerId: "google-calendar",
      userId,
      accessToken,
      refreshToken,
      accessTokenExpiresAt: new Date("2020-01-01T00:00:00Z"),
      scope: SCOPES.join(","),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return { accessToken, refreshToken };
  };

  const accountRows = async () =>
    (
      await t.client.query(
        `select * from account where provider_id = 'google-calendar'`,
      )
    ).rows;

  /** Every table's rows as text, to look for anything HQ kept. */
  const everything = async () => {
    const tables = (
      await t.client.query(
        `select tablename from pg_tables where schemaname = 'public'`,
      )
    ).rows.map((r) => String(r.tablename));
    let text = "";
    for (const name of tables) {
      const rows = await t.client.query(`select t::text as x from "${name}" t`);
      text += rows.rows.map((r) => r.x).join("\n") + "\n";
    }
    return text;
  };

  const fake = createFakeGoogleCalendar();
  fake.set(CALENDARS);
  const deps = {
    fetch: fake.fetch,
    sleep: async () => {},
    env: {
      BETTER_AUTH_SECRET: SECRET,
      GOOGLE_MEMBERS_CLIENT_ID: "client",
      GOOGLE_MEMBERS_CLIENT_SECRET: "secret",
    },
    timeoutMs: 300,
  };
  const read = async (memberId: string) =>
    (await load("@root/server/google/member-calendar.ts")).loadOwnEvents(
      db,
      memberId,
      RANGE,
      deps,
    );

  return {
    ...t,
    s,
    makeMember,
    connect,
    accountRows,
    everything,
    fake,
    deps,
    read,
  };
}

describe("Asking Google for access (criterion 1)", () => {
  it("Confirm HQ asks only for the list of the member's calendars and their events, read-only", async () => {
    const { CALENDAR_SCOPES } = await load(
      "@root/server/google/member-calendar.ts",
    );
    expect([...CALENDAR_SCOPES].sort()).toEqual([...SCOPES].sort());
  });
});

describe("Own events (criteria 2 and 3)", () => {
  it("Confirm a member who hasn't connected has nothing to read", async () => {
    const w = await world();
    const m = await w.makeMember(1);
    expect(await w.read(m.memberId)).toEqual({ status: "not-connected" });
    expect(w.fake.calls).toHaveLength(0);
  });

  it("Confirm a connected member's own events come from Google each time and are not stored", async () => {
    const w = await world();
    const m = await w.makeMember(1);
    await w.connect(m.userId);

    const first = await w.read(m.memberId);
    expect(first.status).toBe("ok");
    expect(first.calendars).toEqual([
      { id: ADDRESS, name: "Personal", shown: true },
      {
        id: "cs-classes@group.calendar.google.com",
        name: "CS classes",
        shown: true,
      },
    ]);
    expect(
      first.events.map(
        (e: { title: string; calendarName: string; allDay: boolean }) => [
          e.title,
          e.calendarName,
          e.allDay,
        ],
      ),
    ).toEqual([
      ["Birthday", "Personal", true],
      ["CS 210 lab", "CS classes", false],
      ["Dentist", "Personal", false],
    ]);
    expect(first.events[2].start).toEqual(new Date("2027-02-12T18:00:00Z"));

    // Google's side changes; HQ shows the change at once, because it asks again.
    w.fake.set([
      {
        ...CALENDARS[0],
        events: [
          {
            title: "Moved dentist",
            start: "2027-02-13T18:00:00Z",
            end: "2027-02-13T19:00:00Z",
          },
        ],
      },
      CALENDARS[1],
    ]);
    const second = await w.read(m.memberId);
    expect(second.events.map((e: { title: string }) => e.title)).toEqual([
      "CS 210 lab",
      "Moved dentist",
    ]);
    expect(w.fake.eventReads()).toBeGreaterThanOrEqual(4);

    // Nothing about the events is kept anywhere in the database.
    const kept = await w.everything();
    for (const title of ["Birthday", "CS 210 lab", "Dentist", "Moved dentist"])
      expect(kept, `the database keeps "${title}"`).not.toContain(title);
  });

  it("Confirm a hidden calendar's events stop showing, and showing it again brings them back", async () => {
    const w = await world();
    const m = await w.makeMember(1);
    await w.connect(m.userId);
    const { setGoogleCalendarShown } = await load(
      "@root/server/actions/google-calendar.ts",
    );
    const actor = { memberId: m.memberId };
    const cs = "cs-classes@group.calendar.google.com";

    expect(
      await setGoogleCalendarShown(w.db, actor, {
        calendarId: cs,
        shown: false,
      }),
    ).toMatchObject({ ok: true });
    const hidden = await w.read(m.memberId);
    expect(
      hidden.events.map((e: { calendarName: string }) => e.calendarName),
    ).not.toContain("CS classes");
    expect(
      hidden.calendars.find((c: { id: string }) => c.id === cs).shown,
    ).toBe(false);
    expect(
      hidden.calendars.find((c: { id: string }) => c.id === ADDRESS).shown,
    ).toBe(true);

    await setGoogleCalendarShown(w.db, actor, { calendarId: cs, shown: true });
    const back = await w.read(m.memberId);
    expect(back.events.map((e: { title: string }) => e.title)).toContain(
      "CS 210 lab",
    );
  });
});

describe("Google slow, down or ended (criterion 5)", () => {
  it("Confirm Google answering 500, garbage or nothing in time is reported as failed, not thrown", async () => {
    const w = await world();
    const m = await w.makeMember(1);
    await w.connect(m.userId);
    for (const mode of ["500", "garbage", "hang"] as const) {
      w.fake.mode(mode);
      expect(await w.read(m.memberId), mode).toEqual({ status: "failed" });
    }
    w.fake.mode("ok");
    expect((await w.read(m.memberId)).status).toBe("ok");
  });

  it("Confirm access Google has ended is reported as access-ended", async () => {
    const w = await world();
    const m = await w.makeMember(1);
    await w.connect(m.userId);
    w.fake.expire();
    expect(await w.read(m.memberId)).toEqual({ status: "access-ended" });
  });
});

describe("Disconnecting (criterion 4)", () => {
  it("Confirm disconnecting deletes everything HQ kept and revokes access with Google", async () => {
    const w = await world();
    const m = await w.makeMember(1);
    const { accessToken, refreshToken } = await w.connect(m.userId);
    const { setGoogleCalendarShown, disconnectGoogleCalendar } = await load(
      "@root/server/actions/google-calendar.ts",
    );
    const actor = { memberId: m.memberId };
    await setGoogleCalendarShown(w.db, actor, {
      calendarId: "cs-classes@group.calendar.google.com",
      shown: false,
    });

    expect(await disconnectGoogleCalendar(w.db, actor, {})).toMatchObject({
      ok: true,
    });

    expect(await w.accountRows()).toHaveLength(0);
    expect(await w.read(m.memberId)).toEqual({ status: "not-connected" });
    const queued = (await w.client.query(`select kind from outbox`)).rows;
    expect(queued.map((r) => r.kind)).toEqual(["google-calendar-revoke"]);

    // The queued work tells Google, then forgets the token.
    globalThis.fetch = w.fake.fetch;
    process.env.BETTER_AUTH_SECRET = SECRET; // the handler decrypts the stored token with it
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    const { processOutbox } = await load("@root/server/jobs/outbox.ts");
    await processOutbox(w.db, {
      "google-calendar-revoke": handlers["google-calendar-revoke"],
    });
    expect(w.fake.revokedTokens).toEqual([REFRESH]);
    const revokeCall = w.fake.calls.find((c) => c.url.includes("/revoke"))!;
    expect(revokeCall.method).toBe("POST");
    const done = (await w.client.query(`select done_at from outbox`)).rows;
    expect(done[0].done_at).not.toBeNull();

    // Nothing of the connection is left: no token (plain or encrypted), no choice.
    const kept = await w.everything();
    for (const secret of [REFRESH, accessToken, refreshToken])
      expect(kept, "a token is still kept").not.toContain(secret);

    // Connecting again starts fresh: the calendar hidden before is shown.
    await w.connect(m.userId);
    const again = await w.read(m.memberId);
    expect(again.calendars.every((c: { shown: boolean }) => c.shown)).toBe(
      true,
    );
  });
});

describe("The calendar-reading switch is off (criterion 6)", () => {
  it("Confirm both actions answer not found and change nothing", async () => {
    const w = await world({ switchState: "off" });
    const m = await w.makeMember(1);
    await w.connect(m.userId);
    const { setGoogleCalendarShown, disconnectGoogleCalendar } = await load(
      "@root/server/actions/google-calendar.ts",
    );
    const actor = { memberId: m.memberId };
    expect(
      await setGoogleCalendarShown(w.db, actor, {
        calendarId: ADDRESS,
        shown: false,
      }),
    ).toEqual({ ok: false, error: "not-found" });
    expect(await disconnectGoogleCalendar(w.db, actor, {})).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(await w.accountRows()).toHaveLength(1);
    expect((await w.client.query(`select 1 from outbox`)).rows).toHaveLength(0);
  });
});
