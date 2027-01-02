// Acceptance tests for the free-time heat map, the server side
// (Vitest, PGlite). The screens are in free-time.spec.ts and
// free-time.switches-off.spec.ts. Google is the calendar fake
// (fake-google-calendar.ts); this file doesn't change it.
//
// The interface these tests build to:
//   server/google/busy-times.ts
//     refreshBusyTimes(db, memberId, deps) -> { status: "ok" | "not-connected" | "failed" | "access-ended" }
//       Reads the member's Count as busy calendars from Google (same deps as loadOwnEvents)
//       for now .. now + 8 weeks and keeps each busy time as start and
//       end only. Never keeps a title or description.
//   server/free-time.ts
//     getFreeTime(db, actor, { accountTypeIds, groupIds, positionIds, weekStart })
//       -> ActionResult<{ members: number; connected: number;
//                         cells: { start: Date; free: number | null }[] }>
//       Needs "edit-all-calendars" and the calendar-reading switch (forbidden / not-found).
//       The audience is everyone with one of those account types this term, in one
//       of those groups' positions or holding one of those positions (counted once).
//       `weekStart` is the week's Sunday, yyyy-mm-dd, in the chapter's time zone.
//       `cells` runs Sunday to Saturday, 7:00 AM to 11:00 PM in half hours (7 x 32),
//       day by day; `free` is how many CONNECTED members have no busy time
//       overlapping the half hour, or null for a half hour already past. It reads
//       only what HQ kept, never Google.
//   server/jobs/handlers.ts  dailyTasks refresh every connected member's busy times.
// The chapter's time zone is UTC here (no settings row), so 18:00Z is 6:00 PM.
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
type Cell = { start: Date; free: number | null };

const SECRET = "test-secret-for-114-0123456789abcdef0123456789";
const SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];
const NOW = new Date("2027-02-01T12:00:00Z"); // a Monday
const WEEK = "2027-02-07"; // the Sunday of the week after
const DAY = "2027-02-10"; // the Wednesday of that week
const CS = "cs-classes@group.calendar.google.com";

const open: Opened[] = [];
const realFetch = globalThis.fetch;
const realEnv = {
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  GOOGLE_MEMBERS_CLIENT_ID: process.env.GOOGLE_MEMBERS_CLIENT_ID,
  GOOGLE_MEMBERS_CLIENT_SECRET: process.env.GOOGLE_MEMBERS_CLIENT_SECRET,
};
afterEach(async () => {
  globalThis.fetch = realFetch;
  for (const [k, v] of Object.entries(realEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* reported by the test itself */
  }
  while (open.length) await open.pop()!.close();
});

const busy = (start: string, end: string, title = "Dentist"): FakeCalendar => ({
  id: "personal",
  name: "Personal",
  events: [{ title, start, end }],
});

async function world(options: { switchState?: "off" } = {}) {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { pinClock } = await load("@root/server/clock.ts");
  pinClock(NOW);
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  if (options.switchState)
    await db
      .insert(s.featureSwitches)
      .values({ name: "calendar-reading", state: options.switchState });

  const [term] = await db
    .insert(s.terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const [type] = await db
    .insert(s.accountTypes)
    .values({ name: "Active" })
    .returning();
  const [group] = await db
    .insert(s.groups)
    .values({ name: "Service Committee" })
    .returning();
  const [position] = await db
    .insert(s.positions)
    .values({ groupId: group.id, name: "Service Chair" })
    .returning();

  let n = 0;
  /** A member with the account type (unless `type: false`), plus any calendars they set. */
  const makeMember = async (o: { type?: boolean } = {}) => {
    n += 1;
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
    if (o.type !== false)
      await db.insert(s.memberAccountTypes).values({
        memberId: m.id,
        termId: term.id,
        accountTypeId: type.id,
      });
    return {
      memberId: m.id as string,
      userId,
      address: `alex${n}@example.com`,
    };
  };

  const connect = async (m: { userId: string; address: string }) =>
    db.insert(s.signInMethods).values({
      id: `account-${m.userId}-${Math.random()}`,
      accountId: m.address,
      providerId: "google-calendar",
      userId: m.userId,
      accessToken: await symmetricEncrypt({ key: SECRET, data: "stale" }),
      refreshToken: await symmetricEncrypt({
        key: SECRET,
        data: `refresh-${m.userId}`,
      }),
      accessTokenExpiresAt: new Date("2020-01-01T00:00:00Z"),
      scope: SCOPES.join(","),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

  // One fake Google per member, so each has their own calendars.
  const fakes = new Map<string, ReturnType<typeof createFakeGoogleCalendar>>();
  const googleOf = (memberId: string) => {
    let f = fakes.get(memberId);
    if (!f) fakes.set(memberId, (f = createFakeGoogleCalendar()));
    return f;
  };
  const depsOf = (memberId: string) => ({
    fetch: googleOf(memberId).fetch,
    sleep: async () => {},
    env: {
      BETTER_AUTH_SECRET: SECRET,
      GOOGLE_MEMBERS_CLIENT_ID: "client",
      GOOGLE_MEMBERS_CLIENT_SECRET: "secret",
    },
    timeoutMs: 300,
  });
  /** A connected member whose Google has these calendars. */
  const connected = async (calendars: FakeCalendar[]) => {
    const m = await makeMember();
    await connect(m);
    googleOf(m.memberId).set(calendars);
    return m;
  };
  const refresh = async (memberId: string) =>
    (await load("@root/server/google/busy-times.ts")).refreshBusyTimes(
      db,
      memberId,
      depsOf(memberId),
    );

  /** A member who can create events this term. */
  const officer = async () => {
    const m = await makeMember({ type: false });
    const [role] = await db
      .insert(s.roles)
      .values({ name: "Event helpers" })
      .returning();
    await db
      .insert(s.rolePermissions)
      .values({ roleId: role.id, permission: "edit-all-calendars" });
    await db
      .insert(s.grants)
      .values({ roleId: role.id, termId: term.id, memberId: m.memberId });
    return m;
  };

  const audience = {
    accountTypeIds: [type.id as string],
    groupIds: [] as string[],
    positionIds: [] as string[],
  };
  const free = async (
    actor: { memberId: string },
    input: Record<string, unknown> = {},
  ) =>
    (await load("@root/server/free-time.ts")).getFreeTime(db, actor, {
      ...audience,
      weekStart: WEEK,
      ...input,
    });
  /** The counts for the half hours starting at these UTC times on DAY. */
  const at = (cells: Cell[], ...times: string[]) =>
    times.map(
      (time) =>
        cells.find((c) => c.start.getTime() === Date.parse(`${DAY}T${time}Z`))
          ?.free,
    );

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

  return {
    ...t,
    s,
    term,
    type,
    group,
    position,
    audience,
    makeMember,
    connect,
    connected,
    googleOf,
    depsOf,
    refresh,
    officer,
    free,
    at,
    everything,
  };
}

describe("Keeping busy times", () => {
  it("Confirm a member who hasn't connected has nothing to refresh", async () => {
    const w = await world();
    const m = await w.makeMember();
    expect((await w.refresh(m.memberId)).status).toBe("not-connected");
    expect(w.googleOf(m.memberId).calls).toHaveLength(0);
  });

  it("Confirm HQ asks Google only for the next 8 weeks", async () => {
    const w = await world();
    const m = await w.connected([
      busy("2027-02-10T18:00:00Z", "2027-02-10T19:00:00Z"),
    ]);
    expect((await w.refresh(m.memberId)).status).toBe("ok");
    const reads = w
      .googleOf(m.memberId)
      .calls.filter((c) => /\/events\b/.test(c.url))
      .map((c) => new URL(c.url).searchParams);
    expect(reads.length).toBeGreaterThan(0);
    const day = 24 * 3600 * 1000;
    for (const q of reads) {
      const min = Date.parse(q.get("timeMin") ?? "");
      const max = Date.parse(q.get("timeMax") ?? "");
      expect(Math.abs(min - NOW.getTime())).toBeLessThanOrEqual(day);
      expect(Math.abs(max - (NOW.getTime() + 56 * day))).toBeLessThanOrEqual(
        day,
      );
    }
  });

  it("Confirm what HQ keeps holds start and end times only: no title, from any calendar", async () => {
    const w = await world();
    const m = await w.connected([
      busy("2027-02-10T18:00:00Z", "2027-02-10T19:00:00Z", "Dentist visit"),
      {
        id: CS,
        name: "CS classes",
        events: [
          {
            title: "CS 210 lab",
            start: "2027-02-10T20:00:00Z",
            end: "2027-02-10T21:00:00Z",
          },
        ],
      },
    ]);
    await w.refresh(m.memberId);
    const kept = await w.everything();
    for (const title of ["Dentist visit", "CS 210 lab"])
      expect(kept, `the database keeps "${title}"`).not.toContain(title);
    // ...yet the busy times are there: they count.
    const result = await w.free(await w.officer());
    expect(w.at(result.data.cells, "17:30:00", "18:00:00", "20:00:00")).toEqual(
      [1, 0, 0],
    );
  });

  it("Confirm a refresh replaces what was kept, so a moved event is counted at its new time only", async () => {
    const w = await world();
    const m = await w.connected([
      busy("2027-02-10T18:00:00Z", "2027-02-10T19:00:00Z"),
    ]);
    await w.refresh(m.memberId);
    w.googleOf(m.memberId).set([
      busy("2027-02-10T20:00:00Z", "2027-02-10T21:00:00Z"),
    ]);
    await w.refresh(m.memberId);
    const result = await w.free(await w.officer());
    expect(w.at(result.data.cells, "18:00:00", "20:00:00")).toEqual([1, 0]);
  });

  it("Confirm the daily sweep refreshes every connected member's busy times", async () => {
    const w = await world();
    const a = await w.connected([
      busy("2027-02-10T18:00:00Z", "2027-02-10T19:00:00Z"),
    ]);
    const b = await w.connected([
      busy("2027-02-10T18:00:00Z", "2027-02-10T18:30:00Z"),
    ]);
    // The sweep reads Google through the global fetch: answer each member by their own fake.
    process.env.BETTER_AUTH_SECRET = SECRET;
    process.env.GOOGLE_MEMBERS_CLIENT_ID = "client";
    process.env.GOOGLE_MEMBERS_CLIENT_SECRET = "secret";
    const byRefresh = new Map(
      [a, b].map((m) => [`refresh-${m.userId}`, m.memberId]),
    );
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      if (String(input).includes("/token")) {
        const refresh = new URLSearchParams(String(init?.body)).get(
          "refresh_token",
        );
        const owner = byRefresh.get(refresh ?? "")!;
        const body = await (await w.googleOf(owner).fetch(input, init)).json();
        // Tag the access token with its owner, so later reads go to their fake.
        return Response.json({
          ...body,
          access_token: `${owner}|${body.access_token}`,
        });
      }
      const token = (
        new Headers(init?.headers).get("authorization") ?? ""
      ).replace("Bearer ", "");
      return w.googleOf(token.split("|")[0]).fetch(input, init);
    }) as typeof fetch;

    const { dailyTasks } = await load("@root/server/jobs/handlers.ts");
    for (const task of dailyTasks)
      await task({ db: w.db, qstash: null }).catch(() => {});

    const result = await w.free(await w.officer());
    expect(result.data.connected).toBe(2);
    // Someone is busy at 18:00 from both calendars' point of view, and only one at 18:30.
    expect(w.at(result.data.cells, "18:00:00", "18:30:00", "19:00:00")).toEqual(
      [0, 1, 2],
    );
  });
});

describe("Counting who is free", () => {
  it("Confirm each half hour counts the connected members with no busy time in it", async () => {
    const w = await world();
    const a = await w.connected([
      busy("2027-02-10T18:00:00Z", "2027-02-10T19:30:00Z"),
    ]);
    const b = await w.connected([
      busy("2027-02-10T19:00:00Z", "2027-02-10T20:00:00Z"),
    ]);
    await w.refresh(a.memberId);
    await w.refresh(b.memberId);
    await w.makeMember(); // in the audience, not connected: never counted as free or busy

    const result = await w.free(await w.officer());
    expect(result.ok).toBe(true);
    const { cells } = result.data;
    expect(cells).toHaveLength(7 * 32);
    // 17:30 both free; 18:00 one busy; 19:00 both busy; 19:30 one busy; 20:00 both free.
    expect(
      w.at(
        cells,
        "17:30:00",
        "18:00:00",
        "18:30:00",
        "19:00:00",
        "19:30:00",
        "20:00:00",
      ),
    ).toEqual([2, 1, 1, 0, 1, 2]);
  });

  it("Confirm a busy time that covers only part of a half hour makes the whole half hour busy", async () => {
    const w = await world();
    const m = await w.connected([
      busy("2027-02-10T18:10:00Z", "2027-02-10T18:20:00Z"),
    ]);
    await w.refresh(m.memberId);
    const result = await w.free(await w.officer());
    expect(w.at(result.data.cells, "17:30:00", "18:00:00", "18:30:00")).toEqual(
      [1, 0, 1],
    );
  });

  it("Confirm the grid runs Sunday to Saturday, 7:00 AM to 11:00 PM, in half hours", async () => {
    const w = await world();
    await w.connected([]);
    const { data } = await w.free(await w.officer());
    const starts = data.cells.map((c: Cell) => c.start.toISOString());
    expect(starts[0]).toBe("2027-02-07T07:00:00.000Z");
    expect(starts[31]).toBe("2027-02-07T22:30:00.000Z");
    expect(starts[32]).toBe("2027-02-08T07:00:00.000Z");
    expect(starts.at(-1)).toBe("2027-02-13T22:30:00.000Z");
  });

  it("Confirm half hours already past are empty, not zero, and the half hour now in progress still counts", async () => {
    const w = await world();
    await w.connected([]);
    const { pinClock } = await load("@root/server/clock.ts");
    pinClock(new Date("2027-02-10T18:15:00Z"));
    const { data } = await w.free(await w.officer());
    // now is 18:15: the 17:30 half hour is over, the 18:00 one is under way.
    expect(w.at(data.cells, "17:30:00", "18:00:00", "18:30:00")).toEqual([
      null,
      1,
      1,
    ]);
  });

  it("Confirm the audience is account types, groups and positions together, each member counted once", async () => {
    const w = await world();
    await w.connected([]); // account type only
    const b = await w.connected([]); // account type and position
    const c = await w.makeMember({ type: false });
    await w.connect(c);
    w.googleOf(c.memberId).set([]); // group position only
    await w.connect(await w.makeMember({ type: false })); // in none of them
    await w.db.insert(w.s.positionHolders).values([
      { positionId: w.position.id, memberId: b.memberId, termId: w.term.id },
      { positionId: w.position.id, memberId: c.memberId, termId: w.term.id },
    ]);
    const officer = await w.officer();

    const byType = await w.free(officer);
    expect([byType.data.members, byType.data.connected]).toEqual([2, 2]);

    const all = await w.free(officer, { groupIds: [w.group.id] });
    expect([all.data.members, all.data.connected]).toEqual([3, 3]);

    const onlyPosition = await w.free(officer, {
      accountTypeIds: [],
      positionIds: [w.position.id],
    });
    expect([onlyPosition.data.members, onlyPosition.data.connected]).toEqual([
      2, 2,
    ]);
  });
});

describe("Counts only, and how many connected", () => {
  it("Confirm the answer holds counts and totals, never names or event details", async () => {
    const w = await world();
    const m = await w.connected([
      busy("2027-02-10T18:00:00Z", "2027-02-10T19:00:00Z", "Dentist visit"),
    ]);
    await w.refresh(m.memberId);
    const result = await w.free(await w.officer());
    expect(Object.keys(result.data).sort()).toEqual([
      "cells",
      "connected",
      "members",
    ]);
    for (const cell of result.data.cells)
      expect(Object.keys(cell).sort()).toEqual(["free", "start"]);
    const text = JSON.stringify(result);
    for (const word of ["Alex", "Kim", "alex", "Dentist", "example"])
      expect(text, `the answer contains "${word}"`).not.toContain(word);
  });

  it("Confirm it says how many of the audience connected: nobody, then one", async () => {
    const w = await world();
    await w.makeMember();
    await w.makeMember();
    const officer = await w.officer();
    const none = await w.free(officer);
    expect([none.data.members, none.data.connected]).toEqual([2, 0]);

    const one = await w.connected([]);
    await w.refresh(one.memberId);
    const after = await w.free(officer);
    expect([after.data.members, after.data.connected]).toEqual([3, 1]);
    expect(w.at(after.data.cells, "18:00:00")).toEqual([1]);
  });
});

describe("Count as busy", () => {
  const twoCalendars = (): FakeCalendar[] => [
    busy("2027-02-10T18:00:00Z", "2027-02-10T19:00:00Z"),
    {
      id: CS,
      name: "CS classes",
      events: [
        {
          title: "CS 210 lab",
          start: "2027-02-10T20:00:00Z",
          end: "2027-02-10T21:00:00Z",
        },
      ],
    },
  ];
  const actions = async () => load("@root/server/actions/google-calendar.ts");
  const notBusy = async (
    w: Awaited<ReturnType<typeof world>>,
    m: { memberId: string },
  ) =>
    (await actions()).setGoogleCalendarBusy(
      w.db,
      { memberId: m.memberId },
      { calendarId: CS, busy: false },
    );
  const hideInFilter = async (
    w: Awaited<ReturnType<typeof world>>,
    m: { memberId: string },
  ) =>
    (await actions()).setGoogleCalendarShown(
      w.db,
      { memberId: m.memberId },
      { calendarId: CS, shown: false },
    );

  it("Confirm a calendar that doesn't count as busy before HQ reads Google adds no busy times", async () => {
    const w = await world();
    const m = await w.connected(twoCalendars());
    expect(await notBusy(w, m)).toMatchObject({ ok: true });
    await w.refresh(m.memberId);
    const result = await w.free(await w.officer());
    expect(w.at(result.data.cells, "18:00:00", "20:00:00")).toEqual([0, 1]);
  });

  it("Confirm turning Count as busy off after the busy times were kept leaves them out of the counts at once, and on brings them back", async () => {
    const w = await world();
    const m = await w.connected(twoCalendars());
    await w.refresh(m.memberId);
    const officer = await w.officer();
    expect(w.at((await w.free(officer)).data.cells, "20:00:00")).toEqual([0]);

    expect(await notBusy(w, m)).toMatchObject({ ok: true });
    const after = await w.free(officer);
    expect(w.at(after.data.cells, "18:00:00", "20:00:00")).toEqual([0, 1]);
    expect(after.data.connected).toBe(1);

    await (
      await actions()
    ).setGoogleCalendarBusy(
      w.db,
      { memberId: m.memberId },
      { calendarId: CS, busy: true },
    );
    expect(w.at((await w.free(officer)).data.cells, "20:00:00")).toEqual([0]);
  });

  it("Confirm hiding a calendar in the Events filter leaves its busy times in the counts, before and after they were kept", async () => {
    const w = await world();
    const m = await w.connected(twoCalendars());
    expect(await hideInFilter(w, m)).toMatchObject({ ok: true });
    await w.refresh(m.memberId);
    const officer = await w.officer();
    expect(
      w.at((await w.free(officer)).data.cells, "18:00:00", "20:00:00"),
    ).toEqual([0, 0]);

    // Showing it again changes nothing either.
    await (
      await actions()
    ).setGoogleCalendarShown(
      w.db,
      { memberId: m.memberId },
      { calendarId: CS, shown: true },
    );
    expect(
      w.at((await w.free(officer)).data.cells, "18:00:00", "20:00:00"),
    ).toEqual([0, 0]);
  });

  it("Confirm an event Google shows as Free, and one the member declined, never count as busy", async () => {
    const w = await world();
    const m = await w.connected([
      {
        id: "personal",
        name: "Personal",
        events: [
          {
            title: "Birthday",
            start: "2027-02-10T18:00:00Z",
            end: "2027-02-10T19:00:00Z",
            free: true,
          },
          {
            title: "Declined meeting",
            start: "2027-02-10T20:00:00Z",
            end: "2027-02-10T21:00:00Z",
            declined: true,
          },
          {
            title: "Dentist",
            start: "2027-02-10T22:00:00Z",
            end: "2027-02-10T23:00:00Z",
          },
        ],
      },
    ]);
    await w.refresh(m.memberId);
    const result = await w.free(await w.officer());
    expect(w.at(result.data.cells, "18:00:00", "20:00:00", "22:00:00")).toEqual(
      [1, 1, 0],
    );
  });
});

describe("Who may see it", () => {
  it("Confirm a member without Edit all calendars or any calendar to edit is refused, and nothing is read from Google", async () => {
    const w = await world();
    const m = await w.connected([]);
    const result = await w.free({ memberId: m.memberId });
    expect(result).toEqual({ ok: false, error: "forbidden" });
    expect(w.googleOf(m.memberId).calls).toHaveLength(0);
  });

  it("Confirm a member who edits one calendar, without Edit all calendars, gets the counts", async () => {
    const w = await world();
    const [calendar] = await w.db
      .insert(w.s.calendars)
      .values({ name: "Meetings", color: "blue" })
      .returning();
    const m = await w.connected([]);
    expect(await w.free({ memberId: m.memberId })).toEqual({
      ok: false,
      error: "forbidden",
    });
    await w.db
      .insert(w.s.calendarEditors)
      .values({ calendarId: calendar.id, memberId: m.memberId });
    const result = await w.free({ memberId: m.memberId });
    expect(result.ok, JSON.stringify(result)).toBe(true);
  });

  it("Confirm someone not signed in is refused", async () => {
    const w = await world();
    const result = await (
      await load("@root/server/free-time.ts")
    ).getFreeTime(w.db, null, { ...w.audience, weekStart: WEEK });
    expect(result).toEqual({ ok: false, error: "not-signed-in" });
  });

  it("Confirm a member with Edit all calendars gets the counts, without HQ asking Google", async () => {
    const w = await world();
    const m = await w.connected([
      busy("2027-02-10T18:00:00Z", "2027-02-10T19:00:00Z"),
    ]);
    await w.refresh(m.memberId);
    const before = w.googleOf(m.memberId).calls.length;
    const result = await w.free(await w.officer());
    expect(result.ok).toBe(true);
    expect(w.googleOf(m.memberId).calls).toHaveLength(before);
  });

  it("Confirm the page's input is checked: a week that isn't a date is invalid input", async () => {
    const w = await world();
    const result = await w.free(await w.officer(), { weekStart: "next week" });
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
  });

  it("Confirm the calendar-reading switch off answers not found", async () => {
    const w = await world({ switchState: "off" });
    await w.connected([]);
    expect(await w.free(await w.officer())).toEqual({
      ok: false,
      error: "not-found",
    });
  });
});

describe("Disconnecting (kept busy times go)", () => {
  it("Confirm disconnecting deletes the busy times HQ kept: connecting again counts none of them", async () => {
    const w = await world();
    const m = await w.connected([
      busy("2027-02-10T18:00:00Z", "2027-02-10T19:00:00Z"),
    ]);
    await w.refresh(m.memberId);
    const { disconnectGoogleCalendar } = await load(
      "@root/server/actions/google-calendar.ts",
    );
    expect(
      await disconnectGoogleCalendar(w.db, { memberId: m.memberId }, {}),
    ).toMatchObject({ ok: true });
    const officer = await w.officer();
    const gone = await w.free(officer);
    expect(gone.data.connected).toBe(0);

    await w.connect(m); // connected again, nothing read yet
    const again = await w.free(officer);
    expect(again.data.connected).toBe(1);
    expect(w.at(again.data.cells, "18:00:00")).toEqual([1]);
  });
});
