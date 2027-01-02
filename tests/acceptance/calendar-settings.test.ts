// Acceptance tests for the chapter's calendars and who can see each one, server
// side (Vitest + PGlite, a fake Google at the fetch edge). The screens are in
// calendar-settings.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/actions/calendars.ts   (permission "manage-calendars", feature "month-calendar")
//     createCalendar(db, actor, { id?, name, color?, audience? }) -> data { id, name }
//       audience is announcements' shape, "everyone" to start:
//         { kind: "everyone" } | { kind: "executive-board" }
//         | { kind: "account-types", accountTypeIds }
//         | { kind: "custom", accountTypeIds, groupIds, positionIds, memberIds }
//       stored as calendar_audiences rows: none for everyone, one row for the
//       executive board group (is_executive_board) for the executive board.
//       Errors, on "audience": "Choose at least one account type." and
//       "Choose who can see it."; on "name": "Give the calendar a name.",
//       "Keep the name to 40 characters or fewer." and "There's already a
//       calendar called Exec board." (any case, any calendar). The maker gets a
//       calendar_editors row. In Google a calendar for everyone is public (the
//       default reader rule) and any other has no default rule.
//     updateCalendar(db, actor, { calendarId, name, color, audience }) -> data { id, name }
//       only a chapter calendar (a requirement's is not-found); renames in Google
//       when the name changed; replaces the audience rows; everyone -> some people
//       removes Google's default rule (DELETE .../acl/default), some -> everyone
//       adds it back
//     describeCalendarAudienceChange(db, actor, { calendarId, audience })
//       -> data { lose: { memberId, name }[], signedUp: { memberId, name }[],
//                 google: "private" | "public" | null, onlySomeInHq, stayHidden,
//                 events: string }  events stands for the events on the calendar
//       (past ones included, not cancelled ones or suggestions not approved),
//       the same for the same events
//       who could see it and won't (live members, by name), which of them have an
//       un-cancelled sign-up for an upcoming event on it, and whether Google changes.
//       The two numbers are 0 unless it becomes public, and count the events on
//       the calendar, past ones included, not cancelled ones or suggestions not
//       approved: stayHidden those kept off public Google calendars, onlySomeInHq
//       the others that only some people can see in APO App
//     updateCalendar(..., asked?: { lose: memberId[], signedUp: memberId[], google,
//       onlySomeInHq, stayHidden, events })  what the person was shown; if the answer is
//       different as it saves, nothing is saved: invalid-input on "asked". A new
//       audience without it saves nothing either: invalid-input on "audience",
//       "This has changed since you opened it. Reload the page to see it."
//     describeCalendarDelete(db, actor, { id }) gains everyEventHasRequirement: boolean
//     deleteCalendar(db, actor, { id, moveTo? })  moveTo is another chapter calendar's id;
//       null or left out sends each event to its main requirement's calendar, and with
//       an event that has none that is invalid-input on "moveTo", "Choose where its
//       events go."; nothing but the calendar is deleted and nobody is notified
//   server/actions/requirements.ts   create and update refuse a name a calendar that
//       isn't the requirement's own has: field "name", "There's already a calendar called Meetings."
//   server/calendars.ts   listCalendars(db) also returns audience: "everyone" | AudienceRow[]
//       and upcomingEvents: number (starting from now; an event with no calendar of its
//       own counts on its main requirement's)
//   server/audience.ts   canSeeCalendar(access, { audience }) -> boolean: everyone, anyone the
//       rows reach (as reachesMember), and always people with "manage-calendars"
//   server/events.ts   getEvent's detail has calendarWhoCanSee (its calendar's audience, its
//       own pick or its main requirement's); canSeeEvent needs the calendar AND the event's own
//       audience, except for the organiser, chairs and people with "edit-all-calendars"
//   server/calendar-view.ts   loadCalendarView leaves out events on calendars the member
//       can't see, and those calendars from its `calendars`
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  allowMoving,
  createFakeCalendarApi,
  type FakeCalendarApi,
  tidyHtml,
} from "./fake-google-calendar-api.ts";
import { changeAudience } from "../support/calendar-audience.ts";
import { accountSetting } from "../support/google-accounts.ts";
import { letMemberSuggestOn } from "./suggester-db-helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");
const REFRESH = "calendar-refresh-token";

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const env = {
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    ...accountSetting("calendar", "calendar@example.test", REFRESH),
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const api: FakeCalendarApi = createFakeCalendarApi();
  allowMoving(api);
  vi.stubGlobal("fetch", api.fetch);

  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  // Potential New Member <- Active (Active builds on it), and Outsider apart.
  const type = (name: string, sortOrder: number, buildsOnId?: string) =>
    insert(s.accountTypes, {
      name,
      pluralName: `${name}s`,
      sortOrder,
      buildsOnId: buildsOnId ?? null,
    });
  const pnm = await type("Potential New Member", 1);
  const active = await type("Active", 2, pnm.id);
  const outsider = await type("Outsider", 3);
  const board = await insert(s.groups, {
    name: "Executive board",
    isExecutiveBoard: true,
  });
  const president = await insert(s.positions, {
    groupId: board.id,
    name: "President",
  });

  const person = async (firstName: string, typeId?: string) => {
    const m = await insert(s.members, {
      firstName,
      lastName: "Tester",
      email: `${firstName.toLowerCase()}@example.test`,
    });
    if (typeId)
      await insert(s.memberAccountTypes, {
        memberId: m.id,
        termId: term.id,
        accountTypeId: typeId,
      });
    return m;
  };
  const granted = async (name: string, ...permissions: string[]) => {
    const m = await person(name, outsider.id);
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions)
      await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  for (const name of ["requirements", "events", "month-calendar"])
    await insert(s.featureSwitches, { name, state: "everyone" });
  await insert(s.featureSwitches, {
    name: "google-calendars",
    state: "everyone",
  });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const reqActions = await load("@root/server/actions/requirements.ts");
  const cal = await load("@root/server/actions/calendars.ts");
  const evActions = await load("@root/server/actions/events.ts");
  const { listCalendars } = await load("@root/server/calendars.ts");
  const { getEvent, canSeeEvent } = await load("@root/server/events.ts");
  const audience = await load("@root/server/audience.ts");
  const check = await load("@root/server/permissions/check.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const { loadCalendarView } = await load("@root/server/calendar-view.ts");

  const setter = await granted("Setter", "set-requirements");
  const manager = await granted("Manager", "manage-calendars");
  const creator = await granted("Creator", "edit-all-calendars");
  const as = { memberId: manager.id };
  const requirement = async (name: string) =>
    (
      await reqActions.createRequirement(
        db,
        { memberId: setter.id },
        { name, kind: "hours" },
      )
    ).data.id as string;
  const make = (name: string, audienceInput?: unknown, extra = {}) =>
    cal.createCalendar(db, as, {
      name,
      ...(audienceInput ? { audience: audienceInput } : {}),
      ...extra,
    });
  const makeId = async (name: string, audienceInput?: unknown) => {
    const r = await make(name, audienceInput);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  const event = async (requirementId: string, over = {}) => {
    const r = await evActions.createEvent(
      db,
      { memberId: creator.id },
      {
        title: "Beach cleanup",
        starts: "2027-03-02T14:00",
        ends: "2027-03-02T16:00",
        attendCredit: [{ requirementId, credit: "2h" }],
        ...over,
      },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  const deliver = async () => {
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    return outbox.processOutbox(db, handlers);
  };
  const rowsOf = async (calendarId: string) =>
    (await db
      .select()
      .from(s.calendarAudiences)
      .where(eq(s.calendarAudiences.calendarId, calendarId))) as Record<
      string,
      any // eslint-disable-line @typescript-eslint/no-explicit-any
    >[];
  const listed = async (name: string) =>
    ((await listCalendars(db)) as any[]).find((c) => c.name === name); // eslint-disable-line @typescript-eslint/no-explicit-any
  const accessOf = (id: string) => check.loadAccess(db, id);
  const custom = (over = {}) => ({
    kind: "custom",
    accountTypeIds: [],
    groupIds: [],
    positionIds: [],
    memberIds: [],
    ...over,
  });

  return {
    ...t,
    s,
    api,
    insert,
    term,
    types: { pnm, active, outsider },
    board,
    president,
    person,
    granted,
    reqActions,
    cal,
    evActions,
    audience,
    getEvent,
    canSeeEvent,
    loadCalendarView,
    setter,
    manager,
    creator,
    as,
    requirement,
    make,
    makeId,
    event,
    deliver,
    rowsOf,
    listed,
    accessOf,
    custom,
  };
}

describe("Making a calendar for some people", () => {
  it("Confirm a calendar for everyone has no audience rows, a public Google calendar and its maker as an editor", async () => {
    const w = await world();
    const r = await w.make("Meetings");
    expect(r.ok).toBe(true);
    expect(r.data).toEqual({ id: expect.any(String), name: "Meetings" });
    expect(await w.rowsOf(r.data.id)).toEqual([]);
    expect((await w.listed("Meetings")).audience).toBe("everyone");

    const editors = await w.db
      .select()
      .from(w.s.calendarEditors)
      .where(eq(w.s.calendarEditors.calendarId, r.data.id));
    expect(editors).toEqual([
      expect.objectContaining({ memberId: w.manager.id }),
    ]);

    await w.deliver();
    expect(w.api.calendar("Meetings").acl).toEqual([
      expect.objectContaining({ role: "reader", scope: { type: "default" } }),
    ]);
  });

  it("Confirm a calendar for the executive board, account types or any mix is saved as audience rows and is private in Google", async () => {
    const w = await world();
    const exec = await w.makeId("Exec board", { kind: "executive-board" });
    expect(await w.rowsOf(exec)).toEqual([
      expect.objectContaining({
        groupId: w.board.id,
        accountTypeId: null,
        positionId: null,
        memberId: null,
      }),
    ]);

    const pnm = await w.makeId("PNM", {
      kind: "account-types",
      accountTypeIds: [w.types.pnm.id],
    });
    expect(await w.rowsOf(pnm)).toEqual([
      expect.objectContaining({ accountTypeId: w.types.pnm.id }),
    ]);

    const someone = await w.person("Dana");
    const mix = await w.makeId(
      "Committee",
      w.custom({
        accountTypeIds: [w.types.outsider.id],
        positionIds: [w.president.id],
        memberIds: [someone.id],
      }),
    );
    const rows = await w.rowsOf(mix);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.memberId).filter(Boolean)).toEqual([someone.id]);
    expect((await w.listed("Committee")).audience).toHaveLength(3);

    await w.deliver();
    for (const name of ["Exec board", "PNM", "Committee"]) {
      expect(w.api.calendar(name), name).toBeDefined();
      expect(w.api.calendar(name).acl, name).toEqual([]);
    }
  });

  it("Confirm a calendar with nobody chosen, a missing, too long or taken name, or no permission is refused and nothing is saved", async () => {
    const w = await world();
    await w.requirement("Service");
    await w.makeId("Exec board");
    const before = ((await w.db.select().from(w.s.calendars)) as unknown[])
      .length;

    const types = await w.make("A", {
      kind: "account-types",
      accountTypeIds: [],
    });
    expect(types.error).toBe("invalid-input");
    expect(types.fieldErrors.audience).toEqual([
      "Choose at least one account type.",
    ]);
    const nobody = await w.make("B", w.custom());
    expect(nobody.fieldErrors.audience).toEqual(["Choose who can see it."]);

    expect((await w.make("  ")).fieldErrors.name).toEqual([
      "Give the calendar a name.",
    ]);
    expect((await w.make("x".repeat(41))).fieldErrors.name).toEqual([
      "Keep the name to 40 characters or fewer.",
    ]);
    expect((await w.make("exec BOARD")).fieldErrors.name).toEqual([
      "There's already a calendar called exec BOARD.",
    ]);
    expect((await w.make("service")).fieldErrors.name).toEqual([
      "There's already a calendar called service.",
    ]);

    const outsider = await w.granted("Nobody", "edit-all-calendars");
    expect(
      await w.cal.createCalendar(
        w.db,
        { memberId: outsider.id },
        { name: "C" },
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(
      ((await w.db.select().from(w.s.calendars)) as unknown[]).length,
    ).toBe(before);
  });

  it("Confirm a requirement can't be made or renamed to a name another calendar has", async () => {
    const w = await world();
    await w.makeId("Meetings");
    const as = { memberId: w.setter.id };
    const made = await w.reqActions.createRequirement(w.db, as, {
      name: "Meetings",
      kind: "hours",
    });
    expect(made.error).toBe("invalid-input");
    expect(made.fieldErrors.name).toEqual([
      "There's already a calendar called Meetings.",
    ]);

    const id = await w.requirement("Service");
    const renamed = await w.reqActions.updateRequirement(w.db, as, {
      id,
      name: "Meetings",
      kind: "hours",
    });
    expect(renamed.fieldErrors.name).toEqual([
      "There's already a calendar called Meetings.",
    ]);
    // Keeping its own name is fine.
    const same = await w.reqActions.updateRequirement(w.db, as, {
      id,
      name: "Service",
      kind: "hours",
    });
    expect(same.ok).toBe(true);
  });
});

describe("Changing a calendar", () => {
  it("Confirm saving renames it in Google, replaces who can see it, and refuses a requirement's calendar", async () => {
    const w = await world();
    const id = await w.makeId("Meetings");
    await w.deliver();
    const r = await changeAudience(w.db, w.as, {
      calendarId: id,
      name: "Chapter meetings",
      color: "red",
      audience: { kind: "account-types", accountTypeIds: [w.types.pnm.id] },
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.ok && r.data).toEqual({ id, name: "Chapter meetings" });
    expect(await w.listed("Chapter meetings")).toMatchObject({ color: "red" });
    expect(await w.rowsOf(id)).toEqual([
      expect.objectContaining({ accountTypeId: w.types.pnm.id }),
    ]);
    await changeAudience(w.db, w.as, {
      calendarId: id,
      name: "Chapter meetings",
      color: "red",
      audience: { kind: "executive-board" },
    });
    expect(await w.rowsOf(id)).toEqual([
      expect.objectContaining({ groupId: w.board.id }),
    ]);
    await w.deliver();
    expect(w.api.calendar("Chapter meetings")).toBeDefined();
    expect(w.api.calendar("Meetings")).toBeUndefined();

    const service = await w.requirement("Service");
    const own = (await w.db.select().from(w.s.calendars)).find(
      (c: { requirementId: string | null }) => c.requirementId === service,
    );
    expect(
      await w.cal.updateCalendar(w.db, w.as, {
        calendarId: own.id,
        name: "Service",
        color: "red",
        audience: { kind: "everyone" },
      }),
    ).toEqual({ ok: false, error: "not-found" });
  });

  it("Confirm going from everyone to some people takes the public rule off the Google calendar, and going back puts it on again", async () => {
    const w = await world();
    const id = await w.makeId("Meetings");
    await w.deliver();
    const save = (audience: object) =>
      changeAudience(w.db, w.as, {
        calendarId: id,
        name: "Meetings",
        color: "blue",
        audience,
      });

    await save({ kind: "executive-board" });
    await w.deliver();
    expect(w.api.calendar("Meetings").acl).toEqual([]);
    expect(
      w.api
        .changes()
        .some((c) => c.method === "DELETE" && c.path.endsWith("/acl/default")),
    ).toBe(true);

    await save({ kind: "account-types", accountTypeIds: [w.types.pnm.id] });
    await w.deliver();
    expect(w.api.calendar("Meetings").acl).toEqual([]);

    await save({ kind: "everyone" });
    await w.deliver();
    expect(w.api.calendar("Meetings").acl).toEqual([
      expect.objectContaining({ role: "reader", scope: { type: "default" } }),
    ]);
  });

  it("Confirm the confirmation lists who loses it, which of them are signed up for an upcoming event on it, and what changes in Google", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const ann = await w.person("Ann", w.types.pnm.id);
    const bob = await w.person("Bob", w.types.active.id);
    const cy = await w.person("Cy", w.types.outsider.id);
    const dee = await w.person("Dee", w.types.pnm.id);
    const gone = await w.person("Gone", w.types.pnm.id);
    await w.db
      .update(w.s.members)
      .set({ removedAt: new Date("2027-02-01T00:00:00Z") })
      .where(eq(w.s.members.id, gone.id));
    const id = await w.makeId("Meetings");
    const coming = await w.event(service, { calendarId: id });
    const past = await w
      .event(service, {
        calendarId: id,
        starts: "2027-02-01T14:00",
        ends: "2027-02-01T16:00",
      })
      .catch(() => null);
    const up = (event: string, who: { id: string }) =>
      w.evActions.signUpForEvent(w.db, { memberId: who.id }, { id: event });
    await up(coming, ann);
    await up(coming, bob);
    await up(coming, dee);
    await w.evActions.cancelEventSignUp(
      w.db,
      { memberId: dee.id },
      { id: coming },
    );
    if (past) await up(past, cy).catch(() => null);

    const said = await w.cal.describeCalendarAudienceChange(w.db, w.as, {
      calendarId: id,
      audience: {
        kind: "account-types",
        accountTypeIds: [w.types.outsider.id],
      },
    });
    expect(said.ok, JSON.stringify(said)).toBe(true);
    const lose = said.data.lose.map((m: { name: string }) => m.name);
    expect(lose).toEqual(
      expect.arrayContaining(["Ann Tester", "Bob Tester", "Dee Tester"]),
    );
    expect(lose).not.toContain("Cy Tester");
    expect(lose).not.toContain("Gone Tester");
    expect(lose).toEqual([...lose].sort((a, b) => a.localeCompare(b)));
    expect(said.data.lose).toContainEqual({
      memberId: ann.id,
      name: "Ann Tester",
    });
    expect(said.data.signedUp).toEqual([
      { memberId: ann.id, name: "Ann Tester" },
      { memberId: bob.id, name: "Bob Tester" },
    ]);
    expect(said.data.google).toBe("private");

    // Pnm reaches Actives too, so only Cy and the others outside lose it.
    const narrower = await w.cal.describeCalendarAudienceChange(w.db, w.as, {
      calendarId: id,
      audience: { kind: "account-types", accountTypeIds: [w.types.pnm.id] },
    });
    const names = narrower.data.lose.map((m: { name: string }) => m.name);
    expect(names).toContain("Cy Tester");
    expect(names).not.toContain("Ann Tester");
    expect(names).not.toContain("Bob Tester");
    expect(narrower.data.signedUp).toEqual([]);

    const same = await w.cal.describeCalendarAudienceChange(w.db, w.as, {
      calendarId: id,
      audience: { kind: "everyone" },
    });
    expect(same.data).toEqual({
      lose: [],
      signedUp: [],
      google: null,
      onlySomeInHq: 0,
      stayHidden: 0,
      events: expect.any(String),
    });
  });

  it("Confirm the confirmation says Google becomes public going back to everyone, and nothing when the audience only narrows", async () => {
    const w = await world();
    const id = await w.makeId("Exec board", { kind: "executive-board" });
    const toEveryone = await w.cal.describeCalendarAudienceChange(w.db, w.as, {
      calendarId: id,
      audience: { kind: "everyone" },
    });
    expect(toEveryone.data).toEqual({
      lose: [],
      signedUp: [],
      google: "public",
      onlySomeInHq: 0,
      stayHidden: 0,
      events: expect.any(String),
    });
    const narrower = await w.cal.describeCalendarAudienceChange(w.db, w.as, {
      calendarId: id,
      audience: { kind: "account-types", accountTypeIds: [w.types.pnm.id] },
    });
    expect(narrower.data.google).toBeNull();
  });
});

describe("Who sees a calendar and its events", () => {
  it("Confirm a calendar is seen by everyone it reaches and always by people with Manage calendars", async () => {
    const w = await world();
    const act = await w.person("Act", w.types.active.id);
    const out = await w.person("Out", w.types.outsider.id);
    const aud = [
      {
        accountTypeId: w.types.pnm.id,
        groupId: null,
        positionId: null,
        memberId: null,
      },
    ];
    const sees = async (id: string, audience: unknown) =>
      w.audience.canSeeCalendar(await w.accessOf(id), { audience });
    expect(await sees(out.id, "everyone")).toBe(true);
    expect(await sees(act.id, aud)).toBe(true);
    expect(await sees(out.id, aud)).toBe(false);
    expect(await sees(w.manager.id, aud)).toBe(true);
    expect(await sees(w.creator.id, aud)).toBe(false);
  });

  it("Confirm an event is seen only with its calendar and its own audience, except by its organiser and people with Edit all calendars", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const pnmOnly = await w.makeId("PNM", {
      kind: "account-types",
      accountTypeIds: [w.types.pnm.id],
    });
    const ann = await w.person("Ann", w.types.pnm.id);
    const cy = await w.person("Cy", w.types.outsider.id);
    const onPnm = await w.event(service, { calendarId: pnmOnly });
    const onService = await w.event(service, { title: "On Service" });

    const detail = await w.getEvent(w.db, onPnm);
    expect(detail.calendarWhoCanSee).toEqual([
      expect.objectContaining({ accountTypeId: w.types.pnm.id }),
    ]);
    expect((await w.getEvent(w.db, onService)).calendarWhoCanSee).toBe(
      "everyone",
    );

    const sees = async (event: string, who: { id: string }) =>
      w.canSeeEvent(await w.accessOf(who.id), await w.getEvent(w.db, event));
    expect(await sees(onPnm, ann)).toBe(true);
    expect(await sees(onPnm, cy)).toBe(false);
    expect(await sees(onPnm, w.creator)).toBe(true);
    expect(await sees(onPnm, w.manager)).toBe(true);
    expect(await sees(onService, cy)).toBe(true);

    // The event's own audience only narrows what the calendar allows.
    await w.db
      .update(w.s.events)
      .set({
        whoCanSee: {
          accountTypeIds: [w.types.outsider.id],
          groupIds: [],
          positionIds: [],
        },
      })
      .where(eq(w.s.events.id, onPnm));
    expect(await sees(onPnm, ann)).toBe(false);
    expect(await sees(onPnm, cy)).toBe(false);
  });

  it("Confirm the Events page leaves out events on calendars a member can't see, and those calendars", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const pnmOnly = await w.makeId("PNM", {
      kind: "account-types",
      accountTypeIds: [w.types.pnm.id],
    });
    const ann = await w.person("Ann", w.types.pnm.id);
    const cy = await w.person("Cy", w.types.outsider.id);
    await w.event(service, { title: "PNM social", calendarId: pnmOnly });
    await w.event(service, { title: "Open to all" });
    const march = {
      from: new Date("2027-03-01T00:00:00Z"),
      to: new Date("2027-04-01T00:00:00Z"),
    };
    const look = async (who: { id: string }) =>
      (await w.loadCalendarView(w.db, who.id, march, {})) as {
        entries: { title: string }[];
        calendars: { name: string }[];
      };
    const forAnn = await look(ann);
    expect(forAnn.entries.map((e) => e.title).sort()).toEqual([
      "Open to all",
      "PNM social",
    ]);
    expect(forAnn.calendars.map((c) => c.name)).toContain("PNM");
    const forCy = await look(cy);
    expect(forCy.entries.map((e) => e.title)).toEqual(["Open to all"]);
    expect(forCy.calendars.map((c) => c.name)).not.toContain("PNM");
    expect((await look(w.manager)).calendars.map((c) => c.name)).toContain(
      "PNM",
    );
  });

  it("Confirm the calendar list counts upcoming events, including those on a requirement's calendar by default, and not cancelled ones", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const meetings = await w.makeId("Meetings");
    await w.event(service);
    await w.event(service, { calendarId: meetings });
    await w.event(service, {
      calendarId: meetings,
      starts: "2027-03-09T14:00",
      ends: "2027-03-09T16:00",
    });
    const cancelled = await w.event(service, { calendarId: meetings });
    await w.evActions.cancelEvent(
      w.db,
      { memberId: w.creator.id },
      { id: cancelled, message: "Rain." },
    );
    expect((await w.listed("Service")).upcomingEvents).toBe(1);
    expect((await w.listed("Meetings")).upcomingEvents).toBe(2);
    expect((await w.listed("Meetings")).audience).toBe("everyone");
  });
});

describe("Deleting a calendar and choosing where its events go", () => {
  it("Confirm the confirmation says whether every event has a requirement, and moving to another calendar moves them, deletes nothing and notifies nobody", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const from = await w.makeId("Old");
    const to = await w.makeId("New");
    const id = await w.event(service, { calendarId: from });
    const notes = async () =>
      ((await w.db.select().from(w.s.notifications)) as unknown[]).length;
    const before = await notes();

    const said = await w.cal.describeCalendarDelete(w.db, w.as, { id: from });
    expect(said.data).toMatchObject({
      name: "Old",
      eventCount: 1,
      everyEventHasRequirement: true,
    });

    const r = await w.cal.deleteCalendar(w.db, w.as, { id: from, moveTo: to });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.getEvent(w.db, id)).calendarId).toBe(to);
    expect(await w.listed("Old")).toBeUndefined();
    expect(await notes()).toBe(before);
    await w.deliver();
    expect(w.api.find(id.replaceAll("-", ""))?.calendar).toBe("New");
  });

  it("Confirm without a main requirement the events can't go back to one: it asks where they go, and moving to another calendar works", async () => {
    const w = await world();
    const from = await w.makeId("Old");
    const to = await w.makeId("New");
    // The action insists on a main requirement, so one that has lost it
    // (its requirement deleted) is made by removing the credit row.
    const orphan = await w.event(await w.requirement("Service"), {
      calendarId: from,
    });
    await w.db
      .delete(w.s.eventCredits)
      .where(eq(w.s.eventCredits.eventId, orphan));

    const said = await w.cal.describeCalendarDelete(w.db, w.as, { id: from });
    expect(said.data.everyEventHasRequirement).toBe(false);

    for (const input of [{ id: from }, { id: from, moveTo: null }]) {
      const refused = await w.cal.deleteCalendar(w.db, w.as, input);
      expect(refused.error).toBe("invalid-input");
      expect(refused.fieldErrors.moveTo).toEqual([
        "Choose where its events go.",
      ]);
    }
    expect(await w.listed("Old")).toBeDefined();

    const r = await w.cal.deleteCalendar(w.db, w.as, { id: from, moveTo: to });
    expect(r.ok).toBe(true);
    expect((await w.getEvent(w.db, orphan)).calendarId).toBe(to);
  });
});

describe("Moving events keeps who can see them", () => {
  for (const [where, moveTo] of [
    ["another calendar for everyone", "calendar"],
    ["their main requirement's calendar", null],
  ] as const) {
    it(`Confirm deleting a calendar for some people and moving its events to ${where} shows them to nobody new`, async () => {
      const w = await world();
      const service = await w.requirement("Service");
      const everyone = await w.makeId("Open");
      const narrow = await w.makeId("PNM", {
        kind: "account-types",
        accountTypeIds: [w.types.pnm.id],
      });
      const ann = await w.person("Ann", w.types.pnm.id);
      const bob = await w.person("Bob", w.types.active.id);
      const cy = await w.person("Cy", w.types.outsider.id);
      const open = await w.event(service, {
        title: "Open event",
        calendarId: narrow,
      });
      const own = await w.event(service, {
        title: "Own audience",
        calendarId: narrow,
      });
      // Actives build on Potential New Members, so this choice is inside both.
      await w.db
        .update(w.s.events)
        .set({
          whoCanSee: {
            accountTypeIds: [w.types.active.id],
            groupIds: [],
            positionIds: [],
          },
        })
        .where(eq(w.s.events.id, own));
      const sees = async (event: string, who: { id: string }) =>
        w.canSeeEvent(await w.accessOf(who.id), await w.getEvent(w.db, event));
      expect(await sees(open, ann)).toBe(true);
      expect(await sees(open, cy)).toBe(false);

      const r = await w.cal.deleteCalendar(w.db, w.as, {
        id: narrow,
        ...(moveTo ? { moveTo: everyone } : { moveTo: null }),
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);

      expect(await sees(open, ann)).toBe(true);
      expect(await sees(open, bob)).toBe(true);
      expect(await sees(open, cy)).toBe(false);
      expect(await sees(own, bob)).toBe(true);
      expect(await sees(own, ann)).toBe(false);
      expect(await sees(own, cy)).toBe(false);
    });
  }

  it("Confirm a member signed up for an event keeps seeing it when its calendar is narrowed away from them, and one who isn't signed up doesn't", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const id = await w.makeId("Meetings");
    const event = await w.event(service, { calendarId: id });
    const signed = await w.person("Sam", w.types.outsider.id);
    const other = await w.person("Otto", w.types.outsider.id);
    const r = await w.evActions.signUpForEvent(
      w.db,
      { memberId: signed.id },
      { id: event },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const saved = await changeAudience(w.db, w.as, {
      calendarId: id,
      name: "Meetings",
      color: "blue",
      audience: { kind: "account-types", accountTypeIds: [w.types.pnm.id] },
    });
    expect(saved.ok, JSON.stringify(saved)).toBe(true);

    const sees = async (who: { id: string }) =>
      w.canSeeEvent(await w.accessOf(who.id), await w.getEvent(w.db, event));
    expect(await sees(signed)).toBe(true);
    expect(await sees(other)).toBe(false);
  });
});

describe("Changing one part of a calendar", () => {
  it("Confirm saving takes any of the name, color and audience and leaves what isn't sent", async () => {
    const w = await world();
    const id = await w.makeId("Meetings");
    const save = async (part: Record<string, unknown>) => {
      const input = { calendarId: id, ...part };
      const r = part.audience
        ? await changeAudience(w.db, w.as, {
            calendarId: id,
            audience: part.audience,
          })
        : await w.cal.updateCalendar(w.db, w.as, input);
      expect(r.ok, JSON.stringify(r)).toBe(true);
    };
    const board = [expect.objectContaining({ groupId: w.board.id })];

    await save({ audience: { kind: "executive-board" } });
    expect(await w.rowsOf(id)).toEqual(board);
    expect(await w.listed("Meetings")).toMatchObject({ color: "blue" });

    await save({ name: "Chapter meetings" });
    expect(await w.rowsOf(id)).toEqual(board);
    expect(await w.listed("Chapter meetings")).toMatchObject({
      color: "blue",
    });

    await save({ color: "red" });
    expect(await w.rowsOf(id)).toEqual(board);
    expect(await w.listed("Chapter meetings")).toMatchObject({ color: "red" });
  });
});

describe("A calendar's audience naming a deleted group or position", () => {
  /** A calendar, and a group and a position that have since been deleted. */
  async function withDeleted() {
    const w = await world();
    const id = await w.makeId("Meetings");
    const insert = async (table: unknown, values: Record<string, unknown>) =>
      (
        (await w.db
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .insert(table as any)
          .values(values)
          .returning()) as { id: string }[]
      )[0]!;
    const group = await insert(w.s.groups, {
      name: "Old committee",
      deletedAt: PINNED,
    });
    const position = await insert(w.s.positions, {
      groupId: group.id,
      name: "Old chair",
      deletedAt: PINNED,
    });
    const save = (part: Record<string, unknown>) =>
      w.cal.updateCalendar(w.db, w.as, { calendarId: id, ...part });
    const custom = (groupIds: string[], positionIds: string[]) => ({
      kind: "custom",
      accountTypeIds: [],
      groupIds,
      positionIds,
      memberIds: [],
    });
    const change = (audience: object) =>
      changeAudience(w.db, w.as, { calendarId: id, audience });
    return { w, id, insert, group, position, save, change, custom };
  }

  it("Confirm saving keeps the live choices and leaves the deleted ones out", async () => {
    const t = await withDeleted();
    const r = await t.change(
      t.custom([t.w.board.id, t.group.id], [t.position.id]),
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await t.w.rowsOf(t.id)).toEqual([
      expect.objectContaining({ groupId: t.w.board.id, positionId: null }),
    ]);
  });

  it("Confirm an audience of only deleted choices is refused, so the calendar is never opened to everyone, and a rename alone leaves its choices", async () => {
    const t = await withDeleted();
    const limited = await t.change({ kind: "executive-board" });
    expect(limited.ok, JSON.stringify(limited)).toBe(true);
    const before = await t.w.rowsOf(t.id);

    expect(
      await t.save({
        audience: t.custom([t.group.id], [t.position.id]),
      }),
    ).toMatchObject({
      ok: false,
      fieldErrors: { audience: ["Choose who can see it."] },
    });
    expect(await t.w.rowsOf(t.id)).toEqual(before);

    await t.insert(t.w.s.calendarAudiences, {
      calendarId: t.id,
      groupId: t.group.id,
    });
    const stored = await t.w.rowsOf(t.id);
    const renamed = await t.save({ name: "Chapter meetings" });
    expect(renamed.ok, JSON.stringify(renamed)).toBe(true);
    expect(await t.w.rowsOf(t.id)).toEqual(stored);
  });
});

type World = Awaited<ReturnType<typeof world>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GoogleCalendar = any;

const googleIdOfEvent = (id: string) => id.replaceAll("-", "");

/** Anyone at all can read a Google calendar with a rule for the default scope. */
const isPublic = (calendar: GoogleCalendar) =>
  (calendar.acl as { scope?: { type?: string } }[]).some(
    (rule) => rule.scope?.type === "default",
  );

/** Every Google calendar holding this HQ event. */
const holding = (w: World, eventId: string): GoogleCalendar[] =>
  w.api
    .calendars()
    .filter((c) => c.events.has(googleIdOfEvent(eventId))) as GoogleCalendar[];

/**
 * Delivers until no work is left: a calendar can be made in one delivery and
 * filled in the next.
 */
async function deliverAll(w: World) {
  const left = async () =>
    (
      (await w.db.select().from(w.s.outbox)) as {
        kind: string;
        doneAt: Date | null;
        lastError: string | null;
      }[]
    ).filter((row) => !row.doneAt);
  for (let i = 0; i < 10; i++) {
    await w.deliver();
    if ((await left()).length === 0) return;
  }
  expect(await left(), "work left in the outbox").toEqual([]);
}

async function dailyCheck(w: World) {
  const { checkGoogleCalendars } = await load(
    "@root/server/google/calendar-sync.ts",
  );
  await checkGoogleCalendars(w.db);
  await deliverAll(w);
}

/**
 * Watches Google after every request from now on, and lists each time one of
 * these events was on a calendar anyone can read.
 */
function watchPublic(w: World, eventIds: string[]) {
  const seen: string[] = [];
  vi.stubGlobal("fetch", (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const answer = await w.api.fetch(input, init);
    for (const id of eventIds)
      for (const c of holding(w, id))
        if (isPublic(c)) seen.push(`${id} on ${c.summary}`);
    return answer;
  }) as typeof fetch);
  return seen;
}

/** The one Google calendar holding the event, which no one else can read. */
function heldPrivately(w: World, eventId: string): GoogleCalendar {
  const on = holding(w, eventId);
  expect(
    on.map((c) => c.summary),
    "calendars holding the event",
  ).toHaveLength(1);
  expect(isPublic(on[0]), `${on[0].summary} is public`).toBe(false);
  return on[0];
}

async function expectUnlisted(w: World, calendar: GoogleCalendar) {
  const { listCalendars } = await load("@root/server/calendars.ts");
  const listed = (await listCalendars(w.db)) as { googleId: string | null }[];
  expect(listed.map((c) => c.googleId)).not.toContain(calendar.id);
}

async function publicLink(w: World, eventId: string) {
  const { eventPublicLink } = await load("@root/server/calendar-sharing.ts");
  return eventPublicLink(w.db, await w.accessOf(w.creator.id), eventId);
}

/** Saves the event again as the form would, with these changes. */
async function edit(
  w: World,
  id: string,
  requirementId: string,
  over: Record<string, unknown> = {},
) {
  const r = await w.evActions.updateEvent(
    w.db,
    { memberId: w.creator.id },
    {
      id,
      title: "Beach cleanup",
      starts: "2027-03-02T14:00",
      ends: "2027-03-02T16:00",
      attendCredit: [{ requirementId, credit: "2h" }],
      ...over,
    },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

/** A calendar for Potential New Members, one for everyone, and an event on the first, all in Google. */
async function limitedWorld() {
  const w = await world();
  const service = await w.requirement("Service");
  const limited = await w.makeId("PNM", {
    kind: "account-types",
    accountTypeIds: [w.types.pnm.id],
  });
  const open = await w.makeId("Open");
  const ann = await w.person("Ann", w.types.pnm.id);
  const id = await w.event(service, { calendarId: limited });
  await deliverAll(w);
  expect(heldPrivately(w, id).summary).toBe("PNM");
  const sees = async (event: string, who: { id: string }) =>
    w.canSeeEvent(await w.accessOf(who.id), await w.getEvent(w.db, event));
  return { w, service, limited, open, ann, id, sees };
}

describe("Events that leave a calendar only some people can see", () => {
  /** The event is off every public calendar, now and after what follows. */
  async function staysPrivate(
    w: World,
    id: string,
    service: string,
    seen: string[],
  ) {
    const holder = heldPrivately(w, id);
    await expectUnlisted(w, holder);
    expect(await publicLink(w, id)).toBeNull();

    await edit(w, id, service, { title: "Beach cleanup, later" });
    await deliverAll(w);
    expect(heldPrivately(w, id).id).toBe(holder.id);
    expect(holder.events.get(googleIdOfEvent(id)).summary).toBe(
      "Beach cleanup, later",
    );

    const calendarsBefore = w.api.calendars().length;
    await dailyCheck(w);
    await dailyCheck(w);
    expect(heldPrivately(w, id).id).toBe(holder.id);
    expect(w.api.calendars()).toHaveLength(calendarsBefore);
    expect(await publicLink(w, id)).toBeNull();
    expect(seen).toEqual([]);
  }

  for (const [where, toOpen] of [
    ["to a calendar for everyone", true],
    ["to their main requirement's calendar", false],
  ] as const) {
    it(`Confirm deleting a calendar for some people and moving its events ${where} keeps them off every public Google calendar`, async () => {
      const { w, service, limited, open, ann, id, sees } = await limitedWorld();
      const cy = await w.person("Cy", w.types.outsider.id);
      const seen = watchPublic(w, [id]);

      const r = await w.cal.deleteCalendar(w.db, w.as, {
        id: limited,
        moveTo: toOpen ? open : null,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      await deliverAll(w);

      expect(await sees(id, ann)).toBe(true);
      expect(await sees(id, cy)).toBe(false);
      await staysPrivate(w, id, service, seen);
    });

    it(`Confirm changing an event's calendar from one for some people ${where} keeps it off every public Google calendar`, async () => {
      const { w, service, open, ann, id, sees } = await limitedWorld();
      const seen = watchPublic(w, [id]);

      await edit(w, id, service, { calendarId: toOpen ? open : null });
      await deliverAll(w);

      expect(await sees(id, ann)).toBe(true);
      expect((await w.getEvent(w.db, id)).calendarId).toBe(
        toOpen ? open : (await w.listed("Service")).id,
      );
      await staysPrivate(w, id, service, seen);
    });
  }

  it("Confirm moving every date of a repeating event off a calendar for some people keeps each one off every public Google calendar", async () => {
    const { w, service, limited, open } = await limitedWorld();
    const first = await w.event(service, {
      title: "Weekly meetup",
      calendarId: limited,
      repeat: {
        every: 1,
        unit: "week",
        days: ["TU"],
        ends: { after: 3 },
      },
    });
    const [{ seriesId }] = await w.db
      .select()
      .from(w.s.events)
      .where(eq(w.s.events.id, first));
    const dates = (
      (await w.db
        .select()
        .from(w.s.events)
        .where(eq(w.s.events.seriesId, seriesId))) as { id: string }[]
    ).map((e) => e.id);
    expect(dates).toHaveLength(3);
    await deliverAll(w);
    const seen = watchPublic(w, dates);

    await edit(w, first, service, {
      title: "Weekly meetup",
      calendarId: open,
      applyTo: "all",
    });
    await deliverAll(w);
    await dailyCheck(w);

    for (const date of dates) {
      expect((await w.getEvent(w.db, date)).calendarId).toBe(open);
      await expectUnlisted(w, heldPrivately(w, date));
      expect(await publicLink(w, date)).toBeNull();
    }
    expect(seen).toEqual([]);
  });

  it("Confirm an event moved off a calendar for some people before Google has it never goes on a public Google calendar", async () => {
    const { w, service, limited, open } = await limitedWorld();
    const id = await w.event(service, { calendarId: limited });
    const seen = watchPublic(w, [id]);

    await edit(w, id, service, { calendarId: open });
    await deliverAll(w);
    await dailyCheck(w);

    await expectUnlisted(w, heldPrivately(w, id));
    expect(seen).toEqual([]);
  });

  it("Confirm events from different calendars for some people share one private Google calendar that HQ makes for itself", async () => {
    const { w, service, open, id } = await limitedWorld();
    const board = await w.makeId("Exec board", { kind: "executive-board" });
    const other = await w.event(service, { calendarId: board });
    await deliverAll(w);

    await edit(w, id, service, { calendarId: open });
    await edit(w, other, service, { calendarId: open });
    await deliverAll(w);
    await dailyCheck(w);

    const holder = heldPrivately(w, id);
    await expectUnlisted(w, holder);
    expect(heldPrivately(w, other).id).toBe(holder.id);
  });

  it("Confirm moving such an event back to a calendar for some people puts it on that calendar in Google", async () => {
    const { w, service, limited, open, id } = await limitedWorld();
    await edit(w, id, service, { calendarId: open });
    await deliverAll(w);
    await expectUnlisted(w, heldPrivately(w, id));

    await edit(w, id, service, { calendarId: limited });
    await deliverAll(w);
    await dailyCheck(w);

    expect(heldPrivately(w, id).summary).toBe("PNM");
    expect(await publicLink(w, id)).toBeNull();
  });

  for (const how of ["changing their calendar", "deleting their calendar"]) {
    it(`Confirm a calendar for some people opened to everyone doesn't have the events that came to it from another such calendar by ${how}`, async () => {
      const { w, service, limited, id } = await limitedWorld();
      const board = await w.makeId("Exec board", { kind: "executive-board" });
      await deliverAll(w);
      if (how === "changing their calendar")
        await edit(w, id, service, { calendarId: board });
      else {
        const r = await w.cal.deleteCalendar(w.db, w.as, {
          id: limited,
          moveTo: board,
        });
        expect(r.ok, JSON.stringify(r)).toBe(true);
      }
      await deliverAll(w);
      heldPrivately(w, id);
      const seen = watchPublic(w, [id]);

      const r = await changeAudience(w.db, w.as, {
        calendarId: board,
        audience: { kind: "everyone" },
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      await deliverAll(w);
      await dailyCheck(w);

      expect(isPublic(w.api.calendar("Exec board"))).toBe(true);
      heldPrivately(w, id);
      expect(await publicLink(w, id)).toBeNull();
      expect(seen).toEqual([]);
    });
  }

  it("Confirm an event on a calendar for everyone is on the public Google calendar and has its public link, also when only some people can see it in APO App", async () => {
    const { w, service, open } = await limitedWorld();
    const plain = await w.event(service, { calendarId: open });
    const narrowed = await w.event(service, {
      calendarId: open,
      whoCanSee: {
        accountTypeIds: [w.types.pnm.id],
        groupIds: [],
        positionIds: [],
      },
    });
    await deliverAll(w);
    await dailyCheck(w);

    for (const id of [plain, narrowed]) {
      const on = holding(w, id);
      expect(on.map((c) => c.summary)).toEqual(["Open"]);
      expect(isPublic(on[0])).toBe(true);
      expect(await publicLink(w, id)).toEqual(expect.any(String));
    }
  });
});

describe("A Google calendar's public rule matches who can see the calendar", () => {
  const DEFAULT_RULE = {
    id: "default",
    role: "reader",
    scope: { type: "default" },
  };

  it("Confirm the daily check leaves a public rule only on the Google calendars of calendars for everyone", async () => {
    const w = await world();
    await w.makeId("Exec board", { kind: "executive-board" });
    await w.makeId("Open");
    await deliverAll(w);
    w.api.calendar("Exec board").acl.push({ ...DEFAULT_RULE });

    await dailyCheck(w);

    expect(isPublic(w.api.calendar("Exec board"))).toBe(false);
    expect(isPublic(w.api.calendar("Open"))).toBe(true);
  });

  /**
   * While Google is still answering the first request to make a calendar
   * public, `change` happens in HQ and the delivery it asks for runs.
   */
  function duringMakingPublic(w: World, change: () => Promise<unknown>) {
    const happened = { yes: false };
    vi.stubGlobal("fetch", (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const url = String(input instanceof Request ? input.url : input);
      if (
        !happened.yes &&
        init?.method === "POST" &&
        /\/acl(\?|$)/.test(url) &&
        JSON.parse(String(init.body)).scope?.type === "default"
      ) {
        happened.yes = true;
        await change();
        await w.deliver();
      }
      return w.api.fetch(input, init);
    }) as typeof fetch);
    return happened;
  }

  const limit = (w: World, calendarId: string) => async () => {
    const r = await changeAudience(w.db, w.as, {
      calendarId,
      audience: { kind: "executive-board" },
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };

  it("Confirm a calendar limited to some people while Google is first making it public ends up without a public rule", async () => {
    const w = await world();
    const id = await w.makeId("Meetings");
    const happened = duringMakingPublic(w, limit(w, id));

    await deliverAll(w);

    expect(happened.yes).toBe(true);
    expect(isPublic(w.api.calendar("Meetings"))).toBe(false);
  });

  it("Confirm a calendar limited again while Google is opening it to everyone ends up without a public rule", async () => {
    const w = await world();
    const id = await w.makeId("Meetings", { kind: "executive-board" });
    await deliverAll(w);
    const opened = await changeAudience(w.db, w.as, {
      calendarId: id,
      audience: { kind: "everyone" },
    });
    expect(opened.ok, JSON.stringify(opened)).toBe(true);
    const happened = duringMakingPublic(w, limit(w, id));

    await deliverAll(w);

    expect(happened.yes).toBe(true);
    expect(isPublic(w.api.calendar("Meetings"))).toBe(false);
  });
});

describe("Choosing Everyone in the chapter for an event kept off public Google calendars", () => {
  const keptOff = async (w: World, id: string): Promise<boolean> =>
    (await w.getEvent(w.db, id)).keepOffPublic;

  const fewPeople = (w: World) => ({
    accountTypeIds: [w.types.pnm.id],
    groupIds: [],
    positionIds: [],
  });

  /** An event moved off a calendar for some people onto one for everyone. */
  async function movedWorld() {
    const made = await limitedWorld();
    await edit(made.w, made.id, made.service, { calendarId: made.open });
    await deliverAll(made.w);
    heldPrivately(made.w, made.id);
    expect(await keptOff(made.w, made.id)).toBe(true);
    return made;
  }

  async function expectPublic(w: World, id: string, calendar: string) {
    expect(await keptOff(w, id)).toBe(false);
    const on = holding(w, id);
    expect(on.map((c) => c.summary)).toEqual([calendar]);
    expect(isPublic(on[0])).toBe(true);
    expect(await publicLink(w, id)).toEqual(expect.any(String));
  }

  async function expectStillOff(w: World, id: string) {
    await deliverAll(w);
    await dailyCheck(w);
    expect(await keptOff(w, id)).toBe(true);
    heldPrivately(w, id);
    expect(await publicLink(w, id)).toBeNull();
  }

  it("Confirm choosing Everyone in the chapter puts the event on its calendar's public Google calendar with its public link", async () => {
    const { w, service, id } = await movedWorld();

    await edit(w, id, service, { whoCanSee: "everyone", choseEveryone: true });
    await deliverAll(w);
    await dailyCheck(w);

    await expectPublic(w, id, "Open");
  });

  it("Confirm choosing Everyone in the chapter in the save that moves the event off a calendar for some people puts it on the public Google calendar", async () => {
    const { w, service, open, id } = await limitedWorld();

    await edit(w, id, service, { calendarId: open, choseEveryone: true });
    await deliverAll(w);
    await dailyCheck(w);

    await expectPublic(w, id, "Open");
  });

  it("Confirm the choice counts for the dates it is applied to that everyone in the chapter can see, and not for a date only some people can see", async () => {
    const { w, service, limited, open } = await limitedWorld();
    const first = await w.event(service, {
      calendarId: limited,
      repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 3 } },
    });
    const [{ seriesId }] = await w.db
      .select()
      .from(w.s.events)
      .where(eq(w.s.events.id, first));
    const dates = (
      (await w.db
        .select()
        .from(w.s.events)
        .where(eq(w.s.events.seriesId, seriesId))) as {
        id: string;
        startsAt: Date;
      }[]
    )
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map((e) => e.id);
    expect(dates).toHaveLength(3);
    const [one, two, three] = dates as [string, string, string];
    await edit(w, one, service, { calendarId: open, applyTo: "all" });
    await edit(w, three, service, {
      starts: "2027-03-16T14:00",
      ends: "2027-03-16T16:00",
      whoCanSee: fewPeople(w),
    });
    await deliverAll(w);

    await edit(w, one, service, { choseEveryone: true });
    await deliverAll(w);
    await expectPublic(w, one, "Open");
    await expectStillOff(w, two);

    await edit(w, one, service, { choseEveryone: true, applyTo: "all" });
    await deliverAll(w);
    await dailyCheck(w);

    await expectPublic(w, one, "Open");
    await expectPublic(w, two, "Open");
    await expectStillOff(w, three);
  });

  it("Confirm saving or moving the event without choosing Everyone in the chapter keeps it off public Google calendars", async () => {
    const { w, service, id } = await movedWorld();

    await edit(w, id, service, { title: "Renamed", whoCanSee: "everyone" });
    await expectStillOff(w, id);
    await edit(w, id, service, { calendarId: null, choseEveryone: false });
    await expectStillOff(w, id);
  });

  it("Confirm the choice sent with only some people chosen keeps the event off public Google calendars", async () => {
    const { w, service, id } = await movedWorld();

    await edit(w, id, service, {
      whoCanSee: fewPeople(w),
      choseEveryone: true,
    });

    await expectStillOff(w, id);
  });

  it("Confirm the choice made while the event is on a calendar only some people can see doesn't count once it moves off", async () => {
    const { w, service, limited, open, id } = await limitedWorld();
    await edit(w, id, service, { choseEveryone: true });
    await edit(w, id, service, { calendarId: open });
    await expectStillOff(w, id);

    await edit(w, id, service, { calendarId: limited });
    await edit(w, id, service, { choseEveryone: true });
    await deliverAll(w);
    await edit(w, id, service, { calendarId: open });
    await expectStillOff(w, id);
  });

  it("Confirm someone who may not edit the event is refused the choice and nothing changes", async () => {
    const { w, service, ann, id } = await movedWorld();

    const refused = await w.evActions.updateEvent(
      w.db,
      { memberId: ann.id },
      {
        id,
        title: "Changed by someone else",
        starts: "2027-03-02T14:00",
        ends: "2027-03-02T16:00",
        attendCredit: [{ requirementId: service, credit: "2h" }],
        choseEveryone: true,
      },
    );

    expect(refused).toEqual({ ok: false, error: "forbidden" });
    expect((await w.getEvent(w.db, id)).title).toBe("Beach cleanup");
    await expectStillOff(w, id);
  });

  it("Confirm a suggester choosing Everyone in the chapter on their waiting suggestion doesn't count, and an editor's choice later does", async () => {
    const { w, service, open } = await limitedWorld();
    const suggester = await w.person("Suggester", w.types.outsider.id);
    const outsiders = await w.makeId("Outsiders", {
      kind: "account-types",
      accountTypeIds: [w.types.outsider.id],
    });
    await letMemberSuggestOn(
      w.db,
      { memberId: suggester.id, termId: w.term.id },
      (await w.db.select({ id: w.s.calendars.id }).from(w.s.calendars)).map(
        (c: { id: string }) => c.id,
      ),
    );
    await deliverAll(w);
    const made = await w.evActions.createEvent(
      w.db,
      { memberId: suggester.id },
      {
        title: "Beach cleanup",
        starts: "2027-03-02T14:00",
        ends: "2027-03-02T16:00",
        attendCredit: [{ requirementId: service, credit: "2h" }],
        calendarId: outsiders,
      },
    );
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const id = made.data.id as string;
    const state = async () =>
      (await w.db.select().from(w.s.events).where(eq(w.s.events.id, id)))[0]
        .suggestionState;
    expect(await state()).toBe("waiting");

    const saved = await w.evActions.updateEvent(
      w.db,
      { memberId: suggester.id },
      {
        id,
        title: "Beach cleanup",
        starts: "2027-03-02T14:00",
        ends: "2027-03-02T16:00",
        attendCredit: [{ requirementId: service, credit: "2h" }],
        calendarId: open,
        choseEveryone: true,
      },
    );
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    expect(await keptOff(w, id)).toBe(true);

    const approved = await (
      await load("@root/server/actions/events.ts")
    ).approveSuggestion(w.db, { memberId: w.creator.id }, { eventId: id });
    expect(approved.ok, JSON.stringify(approved)).toBe(true);
    // Only the work for Google is delivered here: no sending account is set up
    // for the emails about the suggestion.
    for (const row of (await w.db.select().from(w.s.outbox)) as {
      id: string;
      kind: string;
    }[])
      if (!row.kind.startsWith("google-"))
        await w.db.delete(w.s.outbox).where(eq(w.s.outbox.id, row.id));
    await expectStillOff(w, id);

    await edit(w, id, service, { choseEveryone: true });
    await deliverAll(w);
    await expectPublic(w, id, "Open");
  });
});

describe("Text that Google keeps in its own way", () => {
  const DESCRIPTION = [
    "<p>Bring <strong>gloves</strong> &amp; water.</p>",
    '<p><a href="https://example.com/sign-up" data-preview="">Sign up</a></p>',
    "<ul>",
    "<li>Towel</li>",
    "<li>Hat</li>",
    "</ul>",
  ].join("\n");

  /** An event with a formatted description, in a Google that rewrites text. */
  async function tidyingWorld(audience?: unknown) {
    const w = await world();
    w.api.tidiesText();
    const service = await w.requirement("Service");
    const calendarId = await w.makeId("Socials", audience);
    const id = await w.event(service, {
      calendarId,
      description: DESCRIPTION,
    });
    await deliverAll(w);
    const [{ description }] = await w.db
      .select()
      .from(w.s.events)
      .where(eq(w.s.events.id, id));
    const asKept = tidyHtml(description);
    expect(asKept, "Google's text differs from HQ's").not.toBe(description);
    const copy = () => holding(w, id)[0].events.get(googleIdOfEvent(id));
    expect(copy().description).toBe(asKept);
    /** Writes of any event to Google since the given number of changes. */
    const writesSince = (from: number) =>
      w.api
        .changes()
        .slice(from)
        .filter(
          (c) =>
            /\/events(\/[a-v0-9]+)?$/.test(c.path) &&
            ["POST", "PUT", "PATCH"].includes(c.method) &&
            c.body !== null,
        );
    return { w, service, calendarId, id, asKept, copy, writesSince };
  }

  it("Confirm opening a calendar to everyone makes it public with its events' text, writing no event more than once", async () => {
    const { w, service, calendarId, id, asKept, copy, writesSince } =
      await tidyingWorld({ kind: "executive-board" });
    const other = await w.event(service, {
      calendarId,
      description: DESCRIPTION,
    });
    await deliverAll(w);
    const from = w.api.changes().length;

    const opened = await changeAudience(w.db, w.as, {
      calendarId,
      audience: { kind: "everyone" },
    });
    expect(opened.ok, JSON.stringify(opened)).toBe(true);
    for (let i = 0; i < 3; i++) await w.deliver();

    expect(isPublic(w.api.calendar("Socials"))).toBe(true);
    await deliverAll(w);
    expect(copy().description).toBe(asKept);
    for (const event of [id, other]) {
      const written = writesSince(from).filter(
        (c) =>
          c.path.endsWith(`/${googleIdOfEvent(event)}`) ||
          c.body!.id === googleIdOfEvent(event),
      );
      expect(written.length, "writes of one event").toBeLessThanOrEqual(1);
    }
  });

  it("Confirm the daily check leaves an unchanged event alone day after day, and puts back text edited in Google once", async () => {
    const { w, id, asKept, copy, writesSince } = await tidyingWorld();
    const { pinClock } = await load("@root/server/clock.ts");
    let day = 0;
    /** The next day's check, and what it wrote. */
    const nextDay = async () => {
      pinClock(new Date(PINNED.getTime() + ++day * 24 * 60 * 60 * 1000));
      const from = w.api.changes().length;
      await dailyCheck(w);
      return writesSince(from).map((c) => `${c.method} ${c.path}`);
    };

    for (let i = 0; i < 3; i++) expect(await nextDay()).toEqual([]);

    w.api.edit(googleIdOfEvent(id), {
      description: "<p>Changed in Google</p>",
    });
    expect((await nextDay()).length).toBeGreaterThan(0);
    expect(copy().description).toBe(asKept);
    expect(await nextDay()).toEqual([]);
  });
});

describe("A calendar being opened to everyone", () => {
  const HOUR = 60 * 60 * 1000;

  const pin = async (at: Date) =>
    (await load("@root/server/clock.ts")).pinClock(at);
  const openingSince = async (w: World, id: string) =>
    (await w.db.select().from(w.s.calendars).where(eq(w.s.calendars.id, id)))[0]
      .openingSince;
  const googleOf = async (w: World, id: string) => {
    const [row] = await w.db
      .select()
      .from(w.s.calendars)
      .where(eq(w.s.calendars.id, id));
    return w.api
      .calendars()
      .find((c) => c.id === row.googleCalendarId) as GoogleCalendar;
  };
  const setAudience = async (w: World, calendarId: string, kind: string) => {
    const r = await changeAudience(w.db, w.as, {
      calendarId,
      audience: { kind },
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };

  /** Google, except that the requests picked out are refused. */
  function refusing(
    w: World,
    picked: (url: string, init: RequestInit) => boolean,
  ) {
    vi.stubGlobal("fetch", (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const url = String(input instanceof Request ? input.url : input);
      if (init && picked(url, init))
        return new Response('{"error":{"code":400}}', { status: 400 });
      return w.api.fetch(input, init);
    }) as typeof fetch);
    return () => vi.stubGlobal("fetch", w.api.fetch);
  }

  const makingPublic = (url: string, init: RequestInit) =>
    init.method === "POST" && /\/acl(\?|$)/.test(url);

  /** Deliveries, as QStash's calls make them, until they leave what's left alone. */
  async function deliverUntilLeftAlone(w: World) {
    const { processOutbox, DELIVERY_MAX_ATTEMPTS } = await load(
      "@root/server/jobs/outbox.ts",
    );
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    let result = { processed: 0, failed: 0 };
    for (let call = 0; call <= DELIVERY_MAX_ATTEMPTS; call++)
      result = await processOutbox(w.db, handlers, {
        maxAttempts: DELIVERY_MAX_ATTEMPTS,
      });
    expect(result).toEqual({ processed: 0, failed: 0 });
  }

  const heldBy = async (w: World, id: string) =>
    (await w.db.select().from(w.s.calendars).where(eq(w.s.calendars.id, id)))[0]
      .openingHeldBy;

  it("Confirm a calendar Google won't make public says Google stopped it, until it opens or is limited again", async () => {
    const w = await world();
    const opened = await w.makeId("Committee", { kind: "executive-board" });
    const limited = await w.makeId("Crew", { kind: "executive-board" });
    await deliverAll(w);
    const restore = refusing(w, makingPublic);
    await setAudience(w, opened, "everyone");
    await setAudience(w, limited, "everyone");
    expect(await heldBy(w, opened)).toBeNull();

    await w.deliver();

    expect(await heldBy(w, opened)).toBe("google");
    expect(await heldBy(w, limited)).toBe("google");
    expect(await openingSince(w, opened)).toEqual(PINNED);

    await setAudience(w, limited, "executive-board");
    expect(await heldBy(w, limited)).toBeNull();

    restore();
    await deliverAll(w);
    expect(isPublic(await googleOf(w, opened))).toBe(true);
    expect(await heldBy(w, opened)).toBeNull();
    expect(await openingSince(w, opened)).toBeNull();
  });

  for (const [what, keptOff] of [
    ["has to be taken off it", true],
    ["can't be brought up to date on it", false],
  ] as const) {
    it(`Confirm a calendar with an event that ${what} and can't be written says its events stopped it, until it opens or is limited again`, async () => {
      const w = await world();
      const service = await w.requirement("Service");
      const first = await w.makeId("First", { kind: "executive-board" });
      const id = await w.makeId("Second", { kind: "executive-board" });
      const event = await w.event(service, {
        calendarId: keptOff ? first : id,
      });
      await deliverAll(w);
      if (keptOff) {
        // Moved from another calendar for some people, so it may not be public.
        await edit(w, event, service, { calendarId: id });
        await deliverAll(w);
      }
      const googleId = googleIdOfEvent(event);
      const restore = refusing(
        w,
        (url, init) =>
          (init.method ?? "GET") !== "GET" &&
          (url.includes(googleId) || String(init.body).includes(googleId)),
      );
      if (!keptOff)
        await edit(w, event, service, {
          calendarId: id,
          title: "Beach cleanup, later",
        });
      await setAudience(w, id, "everyone");

      await w.deliver();

      expect(await heldBy(w, id)).toBe("events");
      expect(await openingSince(w, id)).toEqual(PINNED);
      expect(isPublic(await googleOf(w, id))).toBe(false);

      if (keptOff) {
        await setAudience(w, id, "executive-board");
        expect(await heldBy(w, id)).toBeNull();
      } else {
        restore();
        await deliverAll(w);
        expect(isPublic(await googleOf(w, id))).toBe(true);
        expect(await heldBy(w, id)).toBeNull();
      }
    });
  }

  it("Confirm a calendar changed to everyone is marked as opening from that moment until Google has it public", async () => {
    const w = await world();
    const id = await w.makeId("Committee", { kind: "executive-board" });
    await deliverAll(w);
    expect(await openingSince(w, id)).toBeNull();

    await setAudience(w, id, "everyone");
    expect(await openingSince(w, id)).toEqual(PINNED);
    await deliverAll(w);

    expect(isPublic(await googleOf(w, id))).toBe(true);
    expect(await openingSince(w, id)).toBeNull();
  });

  it("Confirm a new calendar for everyone is marked as opening until Google has it public, and one for some people never is", async () => {
    const w = await world();
    const open = await w.makeId("Open");
    const limited = await w.makeId("Committee", { kind: "executive-board" });
    expect(await openingSince(w, open)).toEqual(PINNED);
    expect(await openingSince(w, limited)).toBeNull();

    await deliverAll(w);

    expect(await openingSince(w, open)).toBeNull();
    expect(await openingSince(w, limited)).toBeNull();
  });

  it("Confirm limiting a calendar again before it has opened ends the opening", async () => {
    const w = await world();
    const id = await w.makeId("Committee", { kind: "executive-board" });
    await deliverAll(w);
    await setAudience(w, id, "everyone");
    expect(await openingSince(w, id)).toEqual(PINNED);

    await setAudience(w, id, "executive-board");

    expect(await openingSince(w, id)).toBeNull();
    await deliverAll(w);
    expect(isPublic(await googleOf(w, id))).toBe(false);
  });

  it("Confirm a calendar and its events have no public addresses while it is opening", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const id = await w.makeId("Committee", { kind: "executive-board" });
    const event = await w.event(service, { calendarId: id });
    await deliverAll(w);
    await setAudience(w, id, "everyone");

    const { getCalendar } = await load("@root/server/calendars.ts");
    const { calendarAddresses } = await load(
      "@root/server/calendar-sharing.ts",
    );
    const addresses = async () =>
      calendarAddresses(w.db, await getCalendar(w.db, id));
    expect(await addresses()).toBeNull();
    expect(await publicLink(w, event)).toBeNull();

    await deliverAll(w);

    expect(await addresses()).toMatchObject({
      publicUrl: expect.any(String),
    });
    expect(await publicLink(w, event)).toEqual(expect.any(String));
  });

  it("Confirm a calendar Google refuses to make public at every quick try stays private and keeps when it started, until the next day's sweep opens it", async () => {
    const w = await world();
    const id = await w.makeId("Committee", { kind: "executive-board" });
    await deliverAll(w);
    const restore = refusing(w, makingPublic);
    await setAudience(w, id, "everyone");

    await pin(new Date(PINNED.getTime() + HOUR));
    await deliverUntilLeftAlone(w);

    expect(await openingSince(w, id)).toEqual(PINNED);
    expect(isPublic(await googleOf(w, id))).toBe(false);

    restore();
    await pin(new Date(PINNED.getTime() + 24 * HOUR));
    // The sweep runs every waiting row, however often it has failed.
    await w.deliver();

    expect(isPublic(await googleOf(w, id))).toBe(true);
    expect(await openingSince(w, id)).toBeNull();
  });
});

describe("Confirming a change to who can see a calendar", () => {
  const narrow = (w: World) => ({
    accountTypeIds: [w.types.pnm.id],
    groupIds: [],
    positionIds: [],
  });
  const describeChange = async (
    w: World,
    calendarId: string,
    audience: unknown,
  ) => {
    const r = await w.cal.describeCalendarAudienceChange(w.db, w.as, {
      calendarId,
      audience,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data;
  };
  const EVERYONE = { kind: "everyone" };

  /**
   * An executive board calendar holding events of every sort. Three can be
   * seen by only some people in HQ (one of them past), two are kept off public
   * Google calendars (one of which only some people can see too).
   */
  async function mixedWorld() {
    const w = await world();
    const service = await w.requirement("Service");
    const other = await w.makeId("Other", { kind: "executive-board" });
    const elsewhere = await w.makeId("Elsewhere", { kind: "executive-board" });
    const id = await w.makeId("Committee", { kind: "executive-board" });
    const on = (calendarId: string, over = {}) =>
      w.event(service, { calendarId, ...over });
    const some = { whoCanSee: narrow(w) };
    const set = (event: string, values: Record<string, unknown>) =>
      w.db.update(w.s.events).set(values).where(eq(w.s.events.id, event));
    /** Moved here from another calendar for some people. */
    const cameFromOther = async (over: Record<string, unknown> = {}) => {
      const event = await on(other, over);
      await deliverAll(w);
      await edit(w, event, service, { calendarId: id, ...over });
      expect((await w.getEvent(w.db, event)).keepOffPublic).toBe(true);
      return event;
    };

    const forEveryone = await on(id);
    const narrower = [await on(id, some), await on(id, some)];
    const past = await on(id, some);
    await set(past, {
      startsAt: new Date("2027-02-01T22:00:00Z"),
      endsAt: new Date("2027-02-02T00:00:00Z"),
    });
    narrower.push(past);
    const keptOff = [await cameFromOther(), await cameFromOther(some)];
    await set(await on(id, some), { cancelledAt: PINNED });
    await set(await cameFromOther(), { cancelledAt: PINNED });
    await set(await on(id, some), { suggestionState: "waiting" });
    await set(await on(id, some), { suggestionState: "declined" });
    await on(elsewhere, some);
    await deliverAll(w);
    return { w, id, service, forEveryone, narrower, keptOff };
  }

  it("Confirm opening a calendar counts the events on it only some people can see in APO App, and those that stay hidden from people outside", async () => {
    const { w, id } = await mixedWorld();

    expect(await describeChange(w, id, EVERYONE)).toEqual({
      lose: [],
      signedUp: [],
      google: "public",
      onlySomeInHq: 3,
      stayHidden: 2,
      events: expect.any(String),
    });
  });

  it("Confirm the events counted are the ones Google then shows or keeps off the public calendar", async () => {
    const { w, id, forEveryone, narrower, keptOff } = await mixedWorld();
    const said = await describeChange(w, id, EVERYONE);

    const r = await changeAudience(w.db, w.as, {
      calendarId: id,
      audience: EVERYONE,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await deliverAll(w);

    const shown = w.api.calendar("Committee")!;
    expect(isPublic(shown)).toBe(true);
    for (const event of [forEveryone, ...narrower])
      expect(shown.events.has(googleIdOfEvent(event))).toBe(true);
    expect(narrower).toHaveLength(said.onlySomeInHq);
    expect(
      keptOff.filter((e) => !shown.events.has(googleIdOfEvent(e))),
    ).toHaveLength(said.stayHidden);
    for (const event of keptOff) heldPrivately(w, event);
  });

  it("Confirm nothing is counted when a calendar only narrows or goes from everyone to some people", async () => {
    const { w, id, service } = await mixedWorld();
    const none = { onlySomeInHq: 0, stayHidden: 0 };

    expect(
      await describeChange(w, id, {
        kind: "account-types",
        accountTypeIds: [w.types.pnm.id],
      }),
    ).toMatchObject({ google: null, ...none });

    const open = await w.makeId("Open");
    await w.event(service, { calendarId: open, whoCanSee: narrow(w) });
    const moved = await w.event(service, { calendarId: id });
    await deliverAll(w);
    await edit(w, moved, service, { calendarId: open });
    expect((await w.getEvent(w.db, moved)).keepOffPublic).toBe(true);
    expect(
      await describeChange(w, open, { kind: "executive-board" }),
    ).toMatchObject({ google: "private", ...none });
  });

  type Said = {
    lose: { memberId: string }[];
    signedUp: { memberId: string }[];
    google: string | null;
    onlySomeInHq: number;
    stayHidden: number;
    events: string;
  };
  const asShown = (said: Said) => ({
    ...said,
    lose: said.lose.map((m) => m.memberId).reverse(),
    signedUp: said.signedUp.map((m) => m.memberId).reverse(),
  });

  type Setup = {
    w: World;
    service: string;
    calendarId: string;
    event: string;
    member: { id: string };
  };
  const toSomePeople = (w: World) => ({
    kind: "account-types",
    accountTypeIds: [w.types.outsider.id],
  });
  const changes: {
    since: string;
    from?: "executive-board";
    change: (s: Setup) => Promise<unknown>;
  }[] = [
    {
      since: "an event only some people can see was added",
      from: "executive-board",
      change: ({ w, service, calendarId }) =>
        w.event(service, { calendarId, whoCanSee: narrow(w) }),
    },
    {
      since: "an event was limited to some people",
      from: "executive-board",
      change: ({ w, service, calendarId, event }) =>
        edit(w, event, service, { calendarId, whoCanSee: narrow(w) }),
    },
    ...(["executive-board", undefined] as const).flatMap((from) => {
      const which = from
        ? "a calendar being opened"
        : "a calendar being limited";
      return [
        {
          since: `an event everyone can see was added to ${which}`,
          from,
          change: ({ w, service, calendarId }: Setup) =>
            w.event(service, { calendarId }),
        },
        {
          since: `an event was cancelled on ${which}`,
          from,
          change: async ({ w, event }: Setup) => {
            const r = await w.evActions.cancelEvent(
              w.db,
              { memberId: w.creator.id },
              { id: event, message: "Rain." },
            );
            expect(r.ok, JSON.stringify(r)).toBe(true);
          },
        },
      ];
    }),
    {
      since: "someone who would lose it joined",
      change: ({ w }) => w.person("Newcomer", w.types.pnm.id),
    },
    {
      since: "someone who would lose it signed up",
      change: async ({ w, event, member }) => {
        const r = await w.evActions.signUpForEvent(
          w.db,
          { memberId: member.id },
          { id: event },
        );
        expect(r.ok, JSON.stringify(r)).toBe(true);
      },
    },
  ];
  for (const { since, from, change } of changes) {
    it(`Confirm saving is refused with nothing changed when ${since} after the person was asked, and saves once asked again`, async () => {
      const w = await world();
      const service = await w.requirement("Service");
      const member = await w.person("Ann", w.types.pnm.id);
      await w.person("Bob", w.types.pnm.id);
      const calendarId = await w.makeId(
        "Committee",
        from ? { kind: from } : undefined,
      );
      const event = await w.event(service, { calendarId });
      await deliverAll(w);
      const audience = from ? EVERYONE : toSomePeople(w);
      const shown = asShown(await describeChange(w, calendarId, audience));
      await change({ w, service, calendarId, event, member });
      await deliverAll(w);

      const state = async () => ({
        calendar: (
          await w.db
            .select()
            .from(w.s.calendars)
            .where(eq(w.s.calendars.id, calendarId))
        )[0],
        audience: await w.rowsOf(calendarId),
        jobs: (await w.db.select().from(w.s.outbox)).length,
      });
      const before = await state();
      const save = (asked: unknown) =>
        w.cal.updateCalendar(w.db, w.as, {
          calendarId,
          name: "Renamed",
          color: before.calendar.color === "purple" ? "green" : "purple",
          audience,
          asked,
        });

      const refused = await save(shown);
      expect(refused.ok).toBe(false);
      expect(refused.error).toBe("invalid-input");
      expect(refused.fieldErrors.asked).toEqual([expect.any(String)]);
      expect(await state()).toEqual(before);

      const saved = await save(
        asShown(await describeChange(w, calendarId, audience)),
      );
      expect(saved.ok, JSON.stringify(saved)).toBe(true);
      expect((await state()).calendar.name).toBe("Renamed");
    });
  }

  it("Confirm saving with what the person was shown goes through while it is still true, in any order", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const calendarId = await w.makeId("Committee");
    const event = await w.event(service, { calendarId });
    for (const name of ["Ann", "Bob"]) {
      const member = await w.person(name, w.types.pnm.id);
      await w.evActions.signUpForEvent(
        w.db,
        { memberId: member.id },
        { id: event },
      );
    }
    const audience = toSomePeople(w);
    const said = await describeChange(w, calendarId, audience);
    expect(said.signedUp).toHaveLength(2);

    const r = await w.cal.updateCalendar(w.db, w.as, {
      calendarId,
      audience,
      asked: asShown(said),
    });

    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.rowsOf(calendarId)).toHaveLength(1);
  });
});

describe("Saving who can see a calendar without what the question said", () => {
  const RELOAD =
    "This has changed since you opened it. Reload the page to see it.";

  const state = async (w: World, calendarId: string) => ({
    calendar: (
      await w.db
        .select()
        .from(w.s.calendars)
        .where(eq(w.s.calendars.id, calendarId))
    )[0],
    audience: await w.rowsOf(calendarId),
    jobs: (await w.db.select().from(w.s.outbox)).length,
    audit: (await w.db.select().from(w.s.auditLog)).length,
  });

  for (const [change, from, to] of [
    ["opening a calendar to everyone", "executive-board", "everyone"],
    ["limiting a calendar to some people", "everyone", "executive-board"],
  ] as const) {
    it(`Confirm ${change} without it saves nothing and says to reload the page`, async () => {
      const w = await world();
      const id = await w.makeId("Committee", { kind: from });
      await deliverAll(w);
      const before = await state(w, id);

      const r = await w.cal.updateCalendar(w.db, w.as, {
        calendarId: id,
        name: "Renamed",
        color: before.calendar.color === "purple" ? "green" : "purple",
        audience: { kind: to },
      });

      expect(r).toMatchObject({ ok: false, error: "invalid-input" });
      expect(r.fieldErrors).toEqual({ audience: [RELOAD] });
      expect(await state(w, id)).toEqual(before);
    });
  }

  it("Confirm the same audience sent in another order saves without it", async () => {
    const w = await world();
    const first = await w.person("Ann", w.types.pnm.id);
    const second = await w.person("Bob", w.types.pnm.id);
    const audience = w.custom({
      accountTypeIds: [w.types.pnm.id, w.types.outsider.id],
      groupIds: [w.board.id],
      memberIds: [first.id, second.id],
    });
    const id = await w.makeId("Committee", audience);
    await deliverAll(w);
    const before = await state(w, id);

    const r = await w.cal.updateCalendar(w.db, w.as, {
      calendarId: id,
      name: "Renamed",
      color: "red",
      audience: {
        ...audience,
        accountTypeIds: [...audience.accountTypeIds].reverse(),
        memberIds: [...audience.memberIds].reverse(),
      },
    });

    expect(r.ok, JSON.stringify(r)).toBe(true);
    const after = await state(w, id);
    expect(after.calendar).toMatchObject({ name: "Renamed", color: "red" });
    const chosen = (rows: Record<string, unknown>[]) =>
      rows
        .map((a) =>
          JSON.stringify([
            a.accountTypeId,
            a.groupId,
            a.positionId,
            a.memberId,
          ]),
        )
        .sort();
    expect(chosen(after.audience)).toEqual(chosen(before.audience));
  });

  it("Confirm a new name or color alone saves without it", async () => {
    const w = await world();
    const id = await w.makeId("Committee", { kind: "executive-board" });

    for (const part of [{ name: "Renamed" }, { color: "red" }]) {
      const r = await w.cal.updateCalendar(w.db, w.as, {
        calendarId: id,
        ...part,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect((await state(w, id)).calendar).toMatchObject(part);
    }
  });
});
