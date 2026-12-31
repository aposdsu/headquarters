// Acceptance tests for connecting Google Calendar and seeing your
// own events, the server side (Vitest, PGlite). The screens are in
// calendar-connection.spec.ts and calendar-connection.switches-off.spec.ts.
//
// The interface these tests build to:
//   server/google/member-calendar.ts  CALENDAR_SCOPES, loadOwnEvents(db, memberId, {from, to}, deps)
//        -> not-connected | ok {calendars, events} | failed | access-ended
//   server/actions/google-calendar.ts setGoogleCalendarShown(db, actor, {calendarId, shown}) (the Events
//        filter: only what is shown, never busy times),
//        setGoogleCalendarBusy(db, actor, {calendarId, busy}) (Settings > Count as busy; table not_busy_calendars),
//        disconnectGoogleCalendar(db, actor, {}) (queues one "google-calendar-revoke" outbox row)
//   server/jobs/handlers.ts           handlers["google-calendar-revoke"]
// A connected member is a Better Auth `account` row (provider "google-calendar")
// with its tokens encrypted by Better Auth.
import { symmetricEncrypt } from "better-auth/crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  createFakeGoogleCalendar,
  type FakeCalendar,
} from "./fake-google-calendar";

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

const SECRET = "test-secret-for-calendar-0123456789abcdef0123456789";
const ADDRESS = "alex.kim@example.com";
const REFRESH = "fake-refresh-token-calendar";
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
      { title: "Grandma's visit", start: "2027-02-03", end: "2027-02-04" },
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

  let given = 0;
  const connect = async (userId: string, address = ADDRESS) => {
    // Google gives a new refresh token every time an account connects.
    const token = ++given === 1 ? REFRESH : `${REFRESH}-${given}`;
    fake.give(token, address);
    const accessToken = await symmetricEncrypt({
      key: SECRET,
      data: "stale-access",
    });
    const refreshToken = await symmetricEncrypt({ key: SECRET, data: token });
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
    return { token, accessToken, refreshToken };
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
  const disconnect = async (memberId: string) => {
    const { disconnectGoogleCalendar } = await load(
      "@root/server/actions/google-calendar.ts",
    );
    expect(await disconnectGoogleCalendar(db, { memberId }, {})).toMatchObject({
      ok: true,
    });
  };

  /** Carries out the queued revokes, against the fake Google. */
  const runRevokes = async () => {
    globalThis.fetch = fake.fetch;
    process.env.BETTER_AUTH_SECRET = SECRET; // the handler decrypts the stored token with it
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    const { processOutbox } = await load("@root/server/jobs/outbox.ts");
    await processOutbox(db, {
      "google-calendar-revoke": handlers["google-calendar-revoke"],
    });
  };

  const revokeRows = async () =>
    (
      await t.client.query(
        `select done_at, o::text as x from outbox o where kind = 'google-calendar-revoke'`,
      )
    ).rows;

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
    disconnect,
    runRevokes,
    revokeRows,
    fake,
    deps,
    read,
  };
}

describe("Asking Google for access", () => {
  it("Confirm HQ asks only for the list of the member's calendars and their events, read-only", async () => {
    const { CALENDAR_SCOPES } = await load(
      "@root/server/google/member-calendar.ts",
    );
    expect([...CALENDAR_SCOPES].sort()).toEqual([...SCOPES].sort());
  });
});

describe("Own events", () => {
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
      { id: ADDRESS, name: "Personal", shown: true, countsAsBusy: true },
      {
        id: "cs-classes@group.calendar.google.com",
        name: "CS classes",
        shown: true,
        countsAsBusy: true,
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
      ["Grandma's visit", "Personal", true],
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
    for (const title of [
      "Grandma's visit",
      "CS 210 lab",
      "Dentist",
      "Moved dentist",
    ])
      expect(kept, `the database keeps "${title}"`).not.toContain(title);
  });

  it("Confirm a calendar hidden in the Events filter stops showing its events, showing it again brings them back, and neither changes Count as busy", async () => {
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
    const csRow = hidden.calendars.find((c: { id: string }) => c.id === cs);
    expect(csRow.shown).toBe(false);
    expect(csRow.countsAsBusy).toBe(true);
    expect(
      hidden.calendars.find((c: { id: string }) => c.id === ADDRESS),
    ).toMatchObject({ shown: true, countsAsBusy: true });

    await setGoogleCalendarShown(w.db, actor, { calendarId: cs, shown: true });
    const back = await w.read(m.memberId);
    expect(back.events.map((e: { title: string }) => e.title)).toContain(
      "CS 210 lab",
    );
  });

  it("Confirm a calendar that doesn't count as busy still shows its events, marked not busy, and the Filter's choice is untouched", async () => {
    const w = await world();
    const m = await w.makeMember(1);
    await w.connect(m.userId);
    const { setGoogleCalendarBusy } = await load(
      "@root/server/actions/google-calendar.ts",
    );
    const actor = { memberId: m.memberId };
    const cs = "cs-classes@group.calendar.google.com";

    expect(
      await setGoogleCalendarBusy(w.db, actor, { calendarId: cs, busy: false }),
    ).toMatchObject({ ok: true });
    const result = await w.read(m.memberId);
    const lab = result.events.find(
      (e: { title: string }) => e.title === "CS 210 lab",
    );
    expect(lab, "the event still shows").toBeTruthy();
    expect(lab.busy).toBe(false);
    expect(
      result.events.find((e: { title: string }) => e.title === "Dentist").busy,
    ).toBe(true);
    expect(
      result.calendars.find((c: { id: string }) => c.id === cs),
    ).toMatchObject({ shown: true, countsAsBusy: false });
    expect(
      result.calendars.find((c: { id: string }) => c.id === ADDRESS),
    ).toMatchObject({ shown: true, countsAsBusy: true });

    await setGoogleCalendarBusy(w.db, actor, { calendarId: cs, busy: true });
    const back = await w.read(m.memberId);
    expect(
      back.events.find((e: { title: string }) => e.title === "CS 210 lab").busy,
    ).toBe(true);
  });

  it("Confirm an event Google shows as Free or that the member declined is never busy, whatever Count as busy says", async () => {
    const w = await world();
    const m = await w.makeMember(1);
    await w.connect(m.userId);
    w.fake.set([
      {
        id: ADDRESS,
        name: "Personal",
        events: [
          {
            title: "Birthday",
            start: "2027-02-12T18:00:00Z",
            end: "2027-02-12T19:00:00Z",
            free: true,
          },
          {
            title: "Declined",
            start: "2027-02-12T20:00:00Z",
            end: "2027-02-12T21:00:00Z",
            declined: true,
          },
        ],
      },
    ]);
    const result = await w.read(m.memberId);
    expect(
      result.events.map((e: { title: string; busy: boolean }) => [
        e.title,
        e.busy,
      ]),
    ).toEqual([
      ["Birthday", false],
      ["Declined", false],
    ]);
  });

  it("Confirm the Count as busy action is for any member, changes only that member's own choice, and rejects input that isn't a calendar and a yes or no", async () => {
    const w = await world();
    const m = await w.makeMember(1);
    const other = await w.makeMember(2);
    await w.connect(m.userId);
    await w.connect(other.userId, "other@example.com");
    const { setGoogleCalendarBusy } = await load(
      "@root/server/actions/google-calendar.ts",
    );
    await setGoogleCalendarBusy(
      w.db,
      { memberId: m.memberId },
      { calendarId: ADDRESS, busy: false },
    );
    const mine = await w.read(m.memberId);
    expect(
      mine.calendars.find((c: { id: string }) => c.id === ADDRESS).countsAsBusy,
    ).toBe(false);
    const theirs = await w.read(other.memberId);
    expect(
      theirs.calendars.every((c: { countsAsBusy: boolean }) => c.countsAsBusy),
    ).toBe(true);
    expect(
      await setGoogleCalendarBusy(
        w.db,
        { memberId: m.memberId },
        { calendarId: ADDRESS, busy: "no" },
      ),
    ).toMatchObject({ ok: false, error: "invalid-input" });
  });
});

describe("Google slow, down or ended", () => {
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

describe("Disconnecting", () => {
  it("Confirm disconnecting deletes everything HQ kept and revokes access with Google", async () => {
    const w = await world();
    const m = await w.makeMember(1);
    const { accessToken, refreshToken } = await w.connect(m.userId);
    const {
      setGoogleCalendarShown,
      setGoogleCalendarBusy,
      disconnectGoogleCalendar,
    } = await load("@root/server/actions/google-calendar.ts");
    const actor = { memberId: m.memberId };
    await setGoogleCalendarShown(w.db, actor, {
      calendarId: "cs-classes@group.calendar.google.com",
      shown: false,
    });
    await setGoogleCalendarBusy(w.db, actor, {
      calendarId: "cs-classes@group.calendar.google.com",
      busy: false,
    });
    for (const table of ["hidden_calendars", "not_busy_calendars"])
      expect(
        (await w.client.query(`select 1 from ${table}`)).rows,
        `${table} has the choice before disconnecting`,
      ).toHaveLength(1);

    expect(await disconnectGoogleCalendar(w.db, actor, {})).toMatchObject({
      ok: true,
    });

    expect(await w.accountRows()).toHaveLength(0);
    expect(await w.read(m.memberId)).toEqual({ status: "not-connected" });
    const queued = (await w.client.query(`select kind from outbox`)).rows;
    expect(queued.map((r) => r.kind)).toEqual(["google-calendar-revoke"]);

    // The queued work tells Google, then forgets the token.
    await w.runRevokes();
    expect(w.fake.revokedTokens).toEqual([REFRESH]);
    const revokeCall = w.fake.calls.find((c) => c.url.includes("/revoke"))!;
    expect(revokeCall.method).toBe("POST");
    const [done] = await w.revokeRows();
    expect(done.done_at).not.toBeNull();
    // Nor which Google account it was.
    expect(done.x, "the Google account's id is still kept").not.toContain(
      ADDRESS,
    );

    // Nothing of the connection is left: no token (plain or encrypted), no choice.
    const kept = await w.everything();
    for (const secret of [REFRESH, accessToken, refreshToken])
      expect(kept, "a token is still kept").not.toContain(secret);

    // Both choices are deleted.
    for (const table of ["hidden_calendars", "not_busy_calendars"])
      expect(
        (await w.client.query(`select 1 from ${table}`)).rows,
        `${table} still has the choice`,
      ).toHaveLength(0);

    // Connecting again starts fresh: shown, and counting as busy.
    await w.connect(m.userId);
    const again = await w.read(m.memberId);
    expect(
      again.calendars.every(
        (c: { shown: boolean; countsAsBusy: boolean }) =>
          c.shown && c.countsAsBusy,
      ),
    ).toBe(true);
  });
  for (const who of ["the member", "another member"] as const)
    it(`Confirm a late revoke leaves the connection alone when ${who} has connected the same Google account again`, async () => {
      const w = await world();
      const m = await w.makeMember(1);
      const next = who === "the member" ? m : await w.makeMember(2);
      const old = await w.connect(m.userId);
      await w.disconnect(m.memberId);
      await w.connect(next.userId);

      await w.runRevokes();

      expect(
        w.fake.revokedTokens,
        "Google was asked to revoke, which ends the new connection too",
      ).toEqual([]);
      expect(w.fake.calls.filter((c) => c.url.includes("/revoke"))).toEqual([]);
      expect((await w.read(next.memberId)).status).toBe("ok");
      const [row] = await w.revokeRows();
      expect(row.done_at).not.toBeNull();
      for (const kept of [
        old.token,
        old.accessToken,
        old.refreshToken,
        ADDRESS,
      ])
        expect(row.x, "the old connection is still kept").not.toContain(kept);
    });

  it("Confirm connecting a different Google account after disconnecting still has the first one revoked", async () => {
    const w = await world();
    const m = await w.makeMember(1);
    const old = await w.connect(m.userId);
    await w.disconnect(m.memberId);
    await w.connect(m.userId, "alex.other@example.com");

    await w.runRevokes();

    expect(w.fake.revokedTokens).toEqual([old.token]);
    expect((await w.read(m.memberId)).status).toBe("ok");
  });

  it("Confirm deleting a member's account still revokes HQ's access to their Google Calendar", async () => {
    const w = await world();
    const officer = await w.makeMember(1);
    await w.db.insert(w.s.admins).values({ memberId: officer.memberId });
    await w.db
      .insert(w.s.featureSwitches)
      .values({ name: "remove-members", state: "everyone" });
    const m = await w.makeMember(2);
    const old = await w.connect(m.userId);
    process.env.BETTER_AUTH_SECRET = SECRET;
    const { deleteAccount } = await load("@root/server/actions/members.ts");

    expect(
      await deleteAccount(
        w.db,
        { memberId: officer.memberId },
        { memberId: m.memberId },
      ),
    ).toMatchObject({ ok: true });
    expect(await w.accountRows()).toHaveLength(0);
    await w.runRevokes();

    expect(w.fake.revokedTokens).toEqual([old.token]);
  });
});

describe("The calendar-reading switch is off", () => {
  it("Confirm both actions answer not found and change nothing", async () => {
    const w = await world({ switchState: "off" });
    const m = await w.makeMember(1);
    await w.connect(m.userId);
    const {
      setGoogleCalendarShown,
      setGoogleCalendarBusy,
      disconnectGoogleCalendar,
    } = await load("@root/server/actions/google-calendar.ts");
    const actor = { memberId: m.memberId };
    expect(
      await setGoogleCalendarShown(w.db, actor, {
        calendarId: ADDRESS,
        shown: false,
      }),
    ).toEqual({ ok: false, error: "not-found" });
    expect(
      await setGoogleCalendarBusy(w.db, actor, {
        calendarId: ADDRESS,
        busy: false,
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
