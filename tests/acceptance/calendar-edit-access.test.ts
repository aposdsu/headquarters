// Acceptance tests for edit access per calendar, server side (Vitest + PGlite).
// The screens are in calendar-edit-access.spec.ts and the data migration is in
// calendar-edit-access-migration.test.ts.
//
// The interface these tests build to (written before any code):
//   server/permissions/list.ts   "create-events" is gone; "edit-all-calendars"
//       ("Edit all calendars", Events) is held by the executive board to start.
//   server/actions/calendars.ts   setCalendarEditors(db, actor, { calendarId, editors })
//       action "calendars.set-editors", feature "events". editors is a list of
//       { roleId } | { positionId } | { groupId } | { memberId }. It replaces the
//       calendar_editors rows. Refused for a subscribed calendar and for anyone
//       who can't edit the calendar (error "forbidden"; "not-signed-in" without
//       an actor).
//   server/calendars.ts   calendarsToEdit(db, access) -> { id, name, color, requirementId }[]
//       what the event form's Calendar select offers: the chapter's own calendars
//       the member can edit, plus the requirements' calendars they can edit
//       (requirementId set). A subscribed calendar is never offered.
//   server/actions/events.ts   createEvent needs edit access to the calendar the
//       event goes on (calendarId, or the main requirement's calendar when it is
//       left out); updateEvent, cancelEvent and deleteEvent need edit access to
//       the event's calendar, or, while the chapter setting chairsCanEditEvents is
//       on, being its organiser or one of its chairs. Moving an event to another
//       calendar needs edit access to both. cancelEvent refuses an event that has
//       started unless cancelAfterStart is on, and then deletes the credit the
//       event gave (credits with its event_id) and nothing else.
//   server/chapter-settings.ts   getChapterSettings(db) has chairsCanEditEvents and
//       cancelAfterStart, booleans that are false to start;
//       changeChapterSettings accepts both as booleans.
//
// An editor row reaches the member as audience rows do: a position or group
// they hold this term, a role granted to them this term through any grant
// (even a role holding no permission), or the member themselves.
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Each test builds a database and runs many actions, which is slow on a busy machine.
vi.setConfig({ testTimeout: 120_000 });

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
const AFTER_START = new Date("2027-03-02T15:00:00Z");
const FORBIDDEN = { ok: false, error: "forbidden" };

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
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
  const pastTerm = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-25",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const committee = await insert(s.groups, { name: "Service committee" });
  const vp = await insert(s.positions, {
    groupId: committee.id,
    name: "VP of Service",
  });
  const aide = await insert(s.positions, {
    groupId: committee.id,
    name: "Service aide",
  });

  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const roleFor = async (permissions: string[]) => {
    const role = await insert(s.roles, { name: `Role ${++n}` });
    for (const permission of permissions)
      await insert(s.rolePermissions, { roleId: role.id, permission });
    return role;
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await roleFor(permissions);
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  for (const name of ["requirements", "events", "month-calendar"])
    await insert(s.featureSwitches, { name, state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const reqActions = await load("@root/server/actions/requirements.ts");
  const actions = await load("@root/server/actions/events.ts");
  const calActions = await load("@root/server/actions/calendars.ts");
  const settingsActions = await load(
    "@root/server/actions/chapter-settings.ts",
  );
  const { calendarsToEdit } = await load("@root/server/calendars.ts");
  const { getEvent } = await load("@root/server/events.ts");
  const { getChapterSettings } = await load("@root/server/chapter-settings.ts");
  const check = await load("@root/server/permissions/check.ts");

  const setter = await grantedOnly("set-requirements");
  const service = (
    await reqActions.createRequirement(
      db,
      { memberId: setter.id },
      { name: "Service", kind: "hours" },
    )
  ).data.id as string;
  await db
    .insert(s.requirementTerms)
    .values({ requirementId: service, termId: term.id })
    .onConflictDoNothing();

  const calendar = (name: string, over = {}) =>
    insert(s.calendars, { name, color: "blue", ...over });
  const meetings = await calendar("Meetings");
  const socials = await calendar("Socials");
  const subscribed = await calendar("Other chapter", {
    subscribedGoogleId: "other-chapter@group.calendar.google.com",
  });
  const serviceCalendar = (
    await db
      .select()
      .from(s.calendars)
      .where(eq(s.calendars.requirementId, service))
  )[0] as { id: string };

  const editorOf = (calendarId: string, who: Who) =>
    insert(s.calendarEditors, { calendarId, ...who });
  const editorRows = async (calendarId: string) =>
    (
      (await db
        .select()
        .from(s.calendarEditors)
        .where(eq(s.calendarEditors.calendarId, calendarId))) as Record<
        string,
        string | null
      >[]
    )
      .map(({ roleId, positionId, groupId, memberId }) =>
        JSON.stringify(
          Object.fromEntries(
            Object.entries({ roleId, positionId, groupId, memberId }).filter(
              ([, v]) => v,
            ),
          ),
        ),
      )
      .sort();
  const keys = (...editors: Who[]) =>
    editors.map((e) => JSON.stringify(e)).sort();

  const base = (over: Record<string, unknown> = {}) => ({
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId: service, credit: "2h" }],
    ...over,
  });
  const create = (who: { id: string } | null, over = {}) =>
    actions.createEvent(db, who && { memberId: who.id }, base(over));
  const update = (who: { id: string } | null, id: string, over = {}) =>
    actions.updateEvent(db, who && { memberId: who.id }, {
      ...base({ title: "Renamed", ...over }),
      id,
    });
  const cancel = (who: { id: string } | null, id: string) =>
    actions.cancelEvent(db, who && { memberId: who.id }, {
      id,
      message: "Rain.",
    });
  const remove = (who: { id: string } | null, id: string) =>
    actions.deleteEvent(db, who && { memberId: who.id }, { id });
  const get = async (id: string) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (await getEvent(db, id)) as any;
  const accessOf = (memberId: string) => check.loadAccess(db, memberId);
  const offered = async (memberId: string) =>
    (await calendarsToEdit(db, await accessOf(memberId))) as {
      id: string;
      name: string;
      color: string;
      requirementId: string | null;
    }[];
  const settings = async () =>
    (await getChapterSettings(db)) as Record<string, unknown>;
  /** Turns a chapter setting on, as someone allowed to change them. */
  const turnOn = async (...names: string[]) => {
    const boss = await grantedOnly("change-chapter-settings");
    const r = await settingsActions.changeChapterSettings(
      db,
      { memberId: boss.id },
      Object.fromEntries(names.map((name) => [name, true])),
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  /** An event on a chapter calendar, made by someone who can edit them all. */
  const host = await grantedOnly("edit-all-calendars");
  const eventOn = async (calendarId: string | null, over = {}) => {
    const r = await create(host, { calendarId, ...over });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  const exists = async (id: string) => (await get(id)) !== null;

  return {
    ...t,
    s,
    term,
    pastTerm,
    committee,
    vp,
    aide,
    insert,
    member,
    roleFor,
    grantedOnly,
    service,
    setter,
    meetings,
    socials,
    subscribed,
    serviceCalendar,
    editorOf,
    editorRows,
    keys,
    create,
    update,
    cancel,
    remove,
    get,
    exists,
    offered,
    settings,
    turnOn,
    host,
    eventOn,
    actions,
    reqActions,
    calActions,
    settingsActions,
    accessOf,
    clock,
  };
}

type World = Awaited<ReturnType<typeof world>>;

/** A member the editor row of this kind reaches, and the row. */
type Who = Partial<
  Record<"roleId" | "positionId" | "groupId" | "memberId", string>
>;

async function reachedBy(w: World, kind: string) {
  const m = await w.member();
  if (kind === "position") {
    await w.insert(w.s.positionHolders, {
      positionId: w.vp.id,
      memberId: m.id,
      termId: w.term.id,
    });
    return { m, row: { positionId: w.vp.id } };
  }
  if (kind === "group") {
    await w.insert(w.s.positionHolders, {
      positionId: w.aide.id,
      memberId: m.id,
      termId: w.term.id,
    });
    return { m, row: { groupId: w.committee.id } };
  }
  if (kind === "role") {
    // A role that holds no permission at all still makes its holders editors.
    const role = await w.roleFor([]);
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.term.id,
      memberId: m.id,
    });
    return { m, row: { roleId: role.id } };
  }
  return { m, row: { memberId: m.id } };
}

describe("Who a calendar's editors reach", () => {
  for (const kind of ["position", "group", "role", "member"]) {
    it(`Confirm someone a calendar's ${kind} editor reaches can create, change, cancel and delete events on it, and the form's calendar choice lists only calendars they can edit`, async () => {
      const w = await world();
      const { m, row } = await reachedBy(w, kind);
      await w.editorOf(w.meetings.id, row);

      expect(await w.offered(m.id)).toEqual([
        {
          id: w.meetings.id,
          name: "Meetings",
          color: "blue",
          requirementId: null,
        },
      ]);

      const made = await w.create(m, { calendarId: w.meetings.id });
      expect(made.ok, JSON.stringify(made)).toBe(true);
      const id = made.data.id as string;
      expect((await w.get(id)).calendarId).toBe(w.meetings.id);

      const changed = await w.update(m, id, { calendarId: w.meetings.id });
      expect(changed.ok, JSON.stringify(changed)).toBe(true);
      expect((await w.get(id)).title).toBe("Renamed");

      const cancelled = await w.cancel(m, id);
      expect(cancelled.ok, JSON.stringify(cancelled)).toBe(true);
      expect((await w.get(id)).cancelled).not.toBeNull();

      const other = await w.eventOn(w.meetings.id);
      const removed = await w.remove(m, other);
      expect(removed.ok, JSON.stringify(removed)).toBe(true);
      expect(await w.exists(other)).toBe(false);

      // Meetings is the only calendar they edit.
      expect(await w.create(m, { calendarId: w.socials.id })).toEqual(
        FORBIDDEN,
      );
    });
  }

  it("Confirm a role editor reaches whoever holds the role this term through a position, a group or an account type, and nobody who held it in a past term only", async () => {
    const w = await world();
    const role = await w.roleFor([]);
    await w.editorOf(w.meetings.id, { roleId: role.id });

    const byPosition = await w.member();
    await w.insert(w.s.positionHolders, {
      positionId: w.vp.id,
      memberId: byPosition.id,
      termId: w.term.id,
    });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.term.id,
      positionId: w.vp.id,
    });
    const byGroup = await w.member();
    await w.insert(w.s.positionHolders, {
      positionId: w.aide.id,
      memberId: byGroup.id,
      termId: w.term.id,
    });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.term.id,
      groupId: w.committee.id,
    });
    const stranger = await w.member();
    const pastOnly = await w.member();
    const pastRole = await w.roleFor([]);
    await w.editorOf(w.socials.id, { roleId: pastRole.id });
    await w.insert(w.s.grants, {
      roleId: pastRole.id,
      termId: w.pastTerm.id,
      memberId: pastOnly.id,
    });

    for (const who of [byPosition, byGroup]) {
      expect((await w.offered(who.id)).map((c) => c.id)).toContain(
        w.meetings.id,
      );
      const r = await w.create(who, { calendarId: w.meetings.id });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    for (const who of [stranger, pastOnly]) {
      expect(await w.offered(who.id)).toEqual([]);
      expect(await w.create(who, { calendarId: w.meetings.id })).toEqual(
        FORBIDDEN,
      );
      expect(await w.create(who, { calendarId: w.socials.id })).toEqual(
        FORBIDDEN,
      );
    }
  });

  it("Confirm an editor of a requirement's calendar can put events on it, and the form lists it with its requirement", async () => {
    const w = await world();
    const m = await w.member();
    await w.editorOf(w.serviceCalendar.id, { memberId: m.id });

    const offered = await w.offered(m.id);
    expect(offered).toHaveLength(1);
    expect(offered[0]).toMatchObject({
      id: w.serviceCalendar.id,
      requirementId: w.service,
    });
    // Left out, an event goes on its main requirement's calendar.
    const r = await w.create(m);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.create(m, { calendarId: w.meetings.id })).toEqual(FORBIDDEN);
  });
});

describe("Refusing someone who can't edit the calendar", () => {
  it("Confirm someone with no edit access to an event's calendar, and no Edit all calendars, is refused when they create, change, cancel or delete, and nothing changes", async () => {
    const w = await world();
    const outsider = await w.member();
    const elsewhere = await w.member();
    await w.editorOf(w.socials.id, { memberId: elsewhere.id });
    const id = await w.eventOn(w.meetings.id);
    const onService = await w.eventOn(null);

    for (const who of [outsider, elsewhere]) {
      expect(await w.offered(who.id)).toEqual(
        who === outsider ? [] : [expect.objectContaining({ id: w.socials.id })],
      );
      expect(await w.create(who, { calendarId: w.meetings.id })).toEqual(
        FORBIDDEN,
      );
      // No calendar picked: it goes on the main requirement's calendar.
      expect(await w.create(who)).toEqual(FORBIDDEN);
      expect(await w.update(who, id, { calendarId: w.meetings.id })).toEqual(
        FORBIDDEN,
      );
      expect(await w.update(who, onService)).toEqual(FORBIDDEN);
      expect(await w.cancel(who, id)).toEqual(FORBIDDEN);
      expect(await w.remove(who, id)).toEqual(FORBIDDEN);
      expect(await w.remove(who, onService)).toEqual(FORBIDDEN);
    }
    expect((await w.get(id)).title).toBe("Beach cleanup");
    expect((await w.get(id)).cancelled).toBeNull();
    expect(await w.exists(onService)).toBe(true);
    expect(await w.db.select().from(w.s.events)).toHaveLength(2);
    expect(await w.create(null, { calendarId: w.meetings.id })).toMatchObject({
      error: "not-signed-in",
    });
  });
});

describe("Edit all calendars", () => {
  it("Confirm someone with Edit all calendars edits every calendar without being listed as an editor, and the form lists every calendar but a subscribed one", async () => {
    const w = await world();
    const boss = w.host;

    const onMeetings = await w.create(boss, { calendarId: w.meetings.id });
    const onService = await w.create(boss);
    expect(onMeetings.ok, JSON.stringify(onMeetings)).toBe(true);
    expect(onService.ok, JSON.stringify(onService)).toBe(true);
    // Made by someone else, on a calendar nobody lists them for.
    const mine = await w.member();
    await w.editorOf(w.socials.id, { memberId: mine.id });
    const theirs = (await w.create(mine, { calendarId: w.socials.id })).data
      .id as string;

    expect(
      (await w.update(boss, theirs, { calendarId: w.socials.id })).ok,
    ).toBe(true);
    expect((await w.cancel(boss, theirs)).ok).toBe(true);
    expect((await w.remove(boss, onMeetings.data.id)).ok).toBe(true);
    expect((await w.remove(boss, onService.data.id)).ok).toBe(true);

    for (const calendar of [w.meetings, w.socials, w.serviceCalendar]) {
      expect(
        (await w.editorRows(calendar.id)).filter((r) => r.includes(boss.id)),
      ).toEqual([]);
    }
    const ids = (await w.offered(boss.id)).map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        w.meetings.id,
        w.socials.id,
        w.serviceCalendar.id,
      ]),
    );
    expect(ids).not.toContain(w.subscribed.id);
  });
});

describe("Choosing a calendar's editors", () => {
  it("Confirm an editor replaces a calendar's editors, and whoever is added can edit it and whoever is removed can't", async () => {
    const w = await world();
    const editor = await w.member();
    const added = await reachedBy(w, "position");
    const other = await w.member();
    const role = await w.roleFor([]);
    await w.editorOf(w.meetings.id, { memberId: editor.id });
    await w.editorOf(w.socials.id, { memberId: editor.id });

    const everyone = [
      { positionId: w.vp.id },
      { groupId: w.committee.id },
      { roleId: role.id },
      { memberId: other.id },
      { memberId: editor.id },
    ];
    const r = await w.calActions.setCalendarEditors(
      w.db,
      { memberId: editor.id },
      { calendarId: w.meetings.id, editors: everyone },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.editorRows(w.meetings.id)).toEqual(w.keys(...everyone));
    // Another calendar's editors are left alone.
    expect(await w.editorRows(w.socials.id)).toEqual(
      w.keys({ memberId: editor.id }),
    );
    expect((await w.create(added.m, { calendarId: w.meetings.id })).ok).toBe(
      true,
    );

    // The list is replaced, not added to.
    const again = await w.calActions.setCalendarEditors(
      w.db,
      { memberId: editor.id },
      { calendarId: w.meetings.id, editors: [{ memberId: editor.id }] },
    );
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect(await w.editorRows(w.meetings.id)).toEqual(
      w.keys({ memberId: editor.id }),
    );
    expect(await w.create(added.m, { calendarId: w.meetings.id })).toEqual(
      FORBIDDEN,
    );
    expect(await w.create(other, { calendarId: w.meetings.id })).toEqual(
      FORBIDDEN,
    );
  });

  it("Confirm with the editors the page showed, only what that page added or removed is applied to the list as it now stands", async () => {
    const w = await world();
    const [editor, gone, added, elsewhere] = [
      await w.member(),
      await w.member(),
      await w.member(),
      await w.member(),
    ];
    await w.editorOf(w.meetings.id, { memberId: editor.id });
    await w.editorOf(w.meetings.id, { memberId: gone.id });
    const set = async (editors: unknown[], seen?: unknown[]) => {
      const r = await w.calActions.setCalendarEditors(
        w.db,
        { memberId: editor.id },
        { calendarId: w.meetings.id, editors, ...(seen && { seen }) },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
    };
    const stale = [{ memberId: editor.id }, { memberId: gone.id }];

    // Another page removes one; this one, not having seen that, adds someone.
    await set([{ memberId: editor.id }]);
    await set([...stale, { memberId: added.id }], stale);
    expect(await w.editorRows(w.meetings.id)).toEqual(
      w.keys({ memberId: editor.id }, { memberId: added.id }),
    );

    // A removal from a stale page keeps what others added since.
    await set([
      { memberId: editor.id },
      { memberId: gone.id },
      { memberId: elsewhere.id },
    ]);
    await set([{ memberId: editor.id }], stale);
    expect(await w.editorRows(w.meetings.id)).toEqual(
      w.keys({ memberId: editor.id }, { memberId: elsewhere.id }),
    );

    // Adding someone already there lists them once.
    await set([...stale, { memberId: elsewhere.id }], stale);
    expect(await w.editorRows(w.meetings.id)).toEqual(
      w.keys({ memberId: editor.id }, { memberId: elsewhere.id }),
    );
  });

  it("Confirm editors who are a since-deleted group or position don't stop a change and are dropped, while picking one is still refused", async () => {
    const w = await world();
    const editor = await w.member();
    const gone = await w.member();
    const added = await w.member();
    const group = (
      await w.db
        .insert(w.s.groups)
        .values({ name: "Old committee" })
        .returning()
    )[0]!;
    const position = (
      await w.db
        .insert(w.s.positions)
        .values({ groupId: group.id, name: "Old chair" })
        .returning()
    )[0]!;
    for (const who of [
      { memberId: editor.id },
      { memberId: gone.id },
      { groupId: group.id },
      { positionId: position.id },
    ]) {
      await w.editorOf(w.meetings.id, who);
    }
    await w.db
      .update(w.s.positions)
      .set({ deletedAt: PINNED })
      .where(eq(w.s.positions.id, position.id));
    await w.db
      .update(w.s.groups)
      .set({ deletedAt: PINNED })
      .where(eq(w.s.groups.id, group.id));
    const set = (editors: unknown[], seen: unknown[]) =>
      w.calActions.setCalendarEditors(
        w.db,
        { memberId: editor.id },
        { calendarId: w.meetings.id, editors, seen },
      );

    // The page lists neither deleted one.
    const r = await set(
      [{ memberId: editor.id }, { memberId: added.id }],
      [{ memberId: editor.id }, { memberId: gone.id }],
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const now = w.keys({ memberId: editor.id }, { memberId: added.id });
    expect(await w.editorRows(w.meetings.id)).toEqual(now);

    for (const picked of [{ groupId: group.id }, { positionId: position.id }]) {
      expect(
        await set(
          [{ memberId: editor.id }, { memberId: added.id }, picked],
          [{ memberId: editor.id }, { memberId: added.id }],
        ),
      ).toMatchObject({
        ok: false,
        fieldErrors: {
          editors: [
            "One of the people or groups you chose was removed. Reload the page and choose again.",
          ],
        },
      });
    }
    expect(await w.editorRows(w.meetings.id)).toEqual(now);
  });

  it("Confirm someone with Edit all calendars can change any calendar's editors, and a calendar can be left with none", async () => {
    const w = await world();
    const who = await w.member();
    const r = await w.calActions.setCalendarEditors(
      w.db,
      { memberId: w.host.id },
      { calendarId: w.meetings.id, editors: [{ memberId: who.id }] },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.editorRows(w.meetings.id)).toEqual(
      w.keys({ memberId: who.id }),
    );
    const none = await w.calActions.setCalendarEditors(
      w.db,
      { memberId: w.host.id },
      { calendarId: w.meetings.id, editors: [] },
    );
    expect(none.ok, JSON.stringify(none)).toBe(true);
    expect(await w.editorRows(w.meetings.id)).toEqual([]);
  });

  it("Confirm someone who isn't an editor of the calendar, or edits only another one, is refused and nothing changes", async () => {
    const w = await world();
    const editor = await w.member();
    const outsider = await w.member();
    const elsewhere = await w.member();
    await w.editorOf(w.meetings.id, { memberId: editor.id });
    await w.editorOf(w.socials.id, { memberId: elsewhere.id });
    const before = await w.editorRows(w.meetings.id);

    for (const who of [outsider, elsewhere]) {
      expect(
        await w.calActions.setCalendarEditors(
          w.db,
          { memberId: who.id },
          { calendarId: w.meetings.id, editors: [{ memberId: who.id }] },
        ),
      ).toEqual(FORBIDDEN);
    }
    expect(
      await w.calActions.setCalendarEditors(w.db, null, {
        calendarId: w.meetings.id,
        editors: [],
      }),
    ).toMatchObject({ ok: false, error: "not-signed-in" });
    expect(await w.editorRows(w.meetings.id)).toEqual(before);
    expect(await w.editorRows(w.socials.id)).toEqual(
      w.keys({ memberId: elsewhere.id }),
    );
  });

  it("Confirm a subscribed calendar's editors can't be set, even by someone with Edit all calendars", async () => {
    const w = await world();
    const who = await w.member();
    const r = await w.calActions.setCalendarEditors(
      w.db,
      { memberId: w.host.id },
      { calendarId: w.subscribed.id, editors: [{ memberId: who.id }] },
    );
    expect(r.ok).toBe(false);
    expect(await w.editorRows(w.subscribed.id)).toEqual([]);
  });

  it("Confirm a requirement's calendar starts with whoever made the requirement as an editor", async () => {
    const w = await world();
    expect(await w.editorRows(w.serviceCalendar.id)).toEqual(
      w.keys({ memberId: w.setter.id }),
    );
    expect(await w.offered(w.setter.id)).toEqual([
      expect.objectContaining({
        id: w.serviceCalendar.id,
        requirementId: w.service,
      }),
    ]);
  });
});

describe("Moving an event to another calendar", () => {
  it("Confirm moving an event needs edit access to both calendars, and the event stays where it was when either is missing", async () => {
    const w = await world();
    const fromOnly = await w.member();
    const toOnly = await w.member();
    const both = await w.member();
    await w.editorOf(w.meetings.id, { memberId: fromOnly.id });
    await w.editorOf(w.socials.id, { memberId: toOnly.id });
    await w.editorOf(w.meetings.id, { memberId: both.id });
    await w.editorOf(w.socials.id, { memberId: both.id });
    const id = await w.eventOn(w.meetings.id);

    for (const who of [fromOnly, toOnly]) {
      expect(await w.update(who, id, { calendarId: w.socials.id })).toEqual(
        FORBIDDEN,
      );
    }
    expect((await w.get(id)).calendarId).toBe(w.meetings.id);
    expect((await w.get(id)).title).toBe("Beach cleanup");

    const moved = await w.update(both, id, { calendarId: w.socials.id });
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
    expect((await w.get(id)).calendarId).toBe(w.socials.id);

    // Edit all calendars covers both.
    const back = await w.update(w.host, id, { calendarId: w.meetings.id });
    expect(back.ok, JSON.stringify(back)).toBe(true);
    expect((await w.get(id)).calendarId).toBe(w.meetings.id);
  });
});

describe("Chairs can edit their events", () => {
  async function chairWorld() {
    const w = await world();
    const organiser = await w.member();
    const chair = await w.member();
    const stranger = await w.member();
    const id = await w.eventOn(w.meetings.id, {
      organiserId: organiser.id,
      chairIds: [chair.id],
    });
    const another = await w.eventOn(w.meetings.id, {
      organiserId: stranger.id,
    });
    return { w, organiser, chair, stranger, id, another };
  }

  it("Confirm the setting starts off", async () => {
    const w = await world();
    const settings = await w.settings();
    expect(settings.chairsCanEditEvents).toBe(false);
    expect(settings.cancelAfterStart).toBe(false);
  });

  it("Confirm with the setting off an event's organiser and chairs who aren't calendar editors are refused when they change, cancel or delete it", async () => {
    const { w, organiser, chair, id } = await chairWorld();
    for (const who of [organiser, chair]) {
      expect(await w.update(who, id, { calendarId: w.meetings.id })).toEqual(
        FORBIDDEN,
      );
      expect(await w.cancel(who, id)).toEqual(FORBIDDEN);
      expect(await w.remove(who, id)).toEqual(FORBIDDEN);
    }
    expect((await w.get(id)).title).toBe("Beach cleanup");
    expect((await w.get(id)).cancelled).toBeNull();
  });

  it("Confirm with the setting off an organiser or chair who is also a calendar editor still edits the event", async () => {
    const { w, organiser, id } = await chairWorld();
    await w.editorOf(w.meetings.id, { memberId: organiser.id });
    const r = await w.update(organiser, id, { calendarId: w.meetings.id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it("Confirm with the setting on an event's organiser and chairs can change, cancel and delete that event and no other", async () => {
    const { w, organiser, chair, stranger, id, another } = await chairWorld();
    await w.turnOn("chairsCanEditEvents");
    expect((await w.settings()).chairsCanEditEvents).toBe(true);

    // The form sends the chairs again, so the rename keeps them.
    const renamed = await w.update(organiser, id, {
      calendarId: w.meetings.id,
      chairIds: [chair.id],
    });
    expect(renamed.ok, JSON.stringify(renamed)).toBe(true);
    expect((await w.get(id)).title).toBe("Renamed");
    const cancelled = await w.cancel(chair, id);
    expect(cancelled.ok, JSON.stringify(cancelled)).toBe(true);
    const gone = await w.eventOn(w.meetings.id, {
      organiserId: organiser.id,
      chairIds: [chair.id],
    });
    expect((await w.remove(chair, gone)).ok).toBe(true);
    expect(await w.exists(gone)).toBe(false);

    // Someone else's event on the same calendar is still out of reach.
    for (const who of [organiser, chair]) {
      expect(
        await w.update(who, another, { calendarId: w.meetings.id }),
      ).toEqual(FORBIDDEN);
      expect(await w.cancel(who, another)).toEqual(FORBIDDEN);
      expect(await w.remove(who, another)).toEqual(FORBIDDEN);
    }
    // And being neither organiser nor chair still gets nothing.
    expect(await w.cancel(stranger, id)).toEqual(FORBIDDEN);
    expect((await w.get(another)).cancelled).toBeNull();
    // Creating an event is always about the calendar, never the setting.
    expect(await w.create(organiser, { calendarId: w.meetings.id })).toEqual(
      FORBIDDEN,
    );
  });

  it("Confirm an event's organiser and chairs still close it, whatever the setting says", async () => {
    const { w, organiser, chair, stranger, id } = await chairWorld();
    const { canCloseEvent } = await load("@root/server/closing.ts");
    const event = { organiserId: organiser.id, chairIds: [chair.id] };
    expect(id).toBeTruthy();
    for (const on of [false, true]) {
      if (on) await w.turnOn("chairsCanEditEvents");
      expect(canCloseEvent(await w.accessOf(organiser.id), event)).toBe(true);
      expect(canCloseEvent(await w.accessOf(chair.id), event)).toBe(true);
      expect(canCloseEvent(await w.accessOf(stranger.id), event)).toBe(false);
    }
  });
});

describe("Cancelling an event that has started", () => {
  it("Confirm an editor cancels an event that hasn't started with the setting off", async () => {
    const w = await world();
    const id = await w.eventOn(w.meetings.id);
    const r = await w.cancel(w.host, id);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.get(id)).cancelled).not.toBeNull();
  });

  it("Confirm an event that has started can't be cancelled while Cancel after an event starts is off, and nothing changes", async () => {
    const w = await world();
    const id = await w.eventOn(w.meetings.id);
    w.clock.pinClock(AFTER_START);

    const r = await w.cancel(w.host, id);
    expect(r.ok).toBe(false);
    expect((await w.get(id)).cancelled).toBeNull();
  });

  it("Confirm with Cancel after an event starts on, an editor cancels a started event and every credit it gave is taken back while credit added by hand stays", async () => {
    const w = await world();
    await w.turnOn("cancelAfterStart");
    expect((await w.settings()).cancelAfterStart).toBe(true);
    const id = await w.eventOn(w.meetings.id);
    const other = await w.eventOn(w.meetings.id, { title: "Other" });
    const a = await w.member();
    const b = await w.member();
    const credit = (over: Record<string, unknown>) =>
      w.insert(w.s.credits, {
        requirementId: w.service,
        termId: w.term.id,
        memberId: a.id,
        amount: 120,
        source: "event",
        ...over,
      });
    // Closing's credit, a linked event's, and a chair's, all linked to the event.
    const given = [
      await credit({ eventId: id }),
      await credit({ eventId: id, memberId: b.id, source: "linked" }),
      await credit({ eventId: id, memberId: b.id, amount: 30 }),
    ];
    const hand = await credit({
      source: "hand",
      eventId: null,
      addedByMemberId: w.host.id,
      amount: 60,
    });
    const otherEvents = await credit({ eventId: other });
    w.clock.pinClock(AFTER_START);

    const r = await w.cancel(w.host, id);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.get(id)).cancelled).not.toBeNull();
    const left = (await w.db.select().from(w.s.credits)) as { id: string }[];
    expect(left.map((c) => c.id).sort()).toEqual(
      [hand.id, otherEvents.id].sort(),
    );
    for (const c of given) expect(left.map((x) => x.id)).not.toContain(c.id);
  });

  it("Confirm asking what cancelling would do says which credit a started event gives back, and says nothing of credit when it gave none", async () => {
    const w = await world();
    await w.turnOn("cancelAfterStart");
    const id = await w.eventOn(w.meetings.id);
    const { data: fellowship } = await w.reqActions.createRequirement(
      w.db,
      { memberId: w.setter.id },
      { name: "Fellowship", kind: "count" },
    );
    const [a, b] = [await w.member(), await w.member()];
    const credit = (over: Record<string, unknown>) =>
      w.insert(w.s.credits, {
        requirementId: w.service,
        termId: w.term.id,
        memberId: a.id,
        eventId: id,
        amount: 120,
        source: "event",
        ...over,
      });
    const taken = async () => {
      const r = await w.actions.describeEventCancel(
        w.db,
        { memberId: w.host.id },
        { id, applyTo: "this" },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return r.data.creditTaken;
    };
    w.clock.pinClock(AFTER_START);
    expect(await taken()).toBeNull();

    // Attending and chairing, 3 hours in all, and an event toward Fellowship.
    await credit({});
    await credit({ amount: 60 });
    await credit({ requirementId: fellowship.id, amount: 1 });
    // Counted without giving credit, so there's nothing to lose.
    await credit({ memberId: b.id, amount: 0 });
    const start =
      "It has already started, so the credit it gave is taken back: ";
    expect(await taken()).toBe(
      `${start}1 member loses Service 3h and Fellowship 1.`,
    );
    await credit({ memberId: b.id, amount: 180, source: "linked" });
    await credit({ memberId: b.id, requirementId: fellowship.id, amount: 1 });
    expect(await taken()).toBe(
      `${start}2 members lose Service 3h and Fellowship 1.`,
    );
    // Different amounts: no one amount is true of everyone.
    await credit({ memberId: b.id, amount: 30 });
    expect(await taken()).toBe(
      `${start}2 members lose Service and Fellowship credit.`,
    );
  });

  it("Confirm someone who can't edit the calendar is still refused after the event has started, with the setting on", async () => {
    const w = await world();
    await w.turnOn("cancelAfterStart");
    const id = await w.eventOn(w.meetings.id);
    w.clock.pinClock(AFTER_START);
    const outsider = await w.member();
    expect(await w.cancel(outsider, id)).toEqual(FORBIDDEN);
    expect((await w.get(id)).cancelled).toBeNull();
  });
});

describe("The chapter settings", () => {
  it("Confirm someone who can change chapter settings turns either setting on and off, and it applies from then on", async () => {
    const w = await world();
    const boss = await w.grantedOnly("change-chapter-settings");
    const change = (input: Record<string, boolean>) =>
      w.settingsActions.changeChapterSettings(
        w.db,
        { memberId: boss.id },
        input,
      );

    expect((await change({ chairsCanEditEvents: true })).ok).toBe(true);
    expect(await w.settings()).toMatchObject({
      chairsCanEditEvents: true,
      cancelAfterStart: false,
    });
    expect((await change({ cancelAfterStart: true })).ok).toBe(true);
    expect(await w.settings()).toMatchObject({
      chairsCanEditEvents: true,
      cancelAfterStart: true,
    });
    expect(
      (await change({ chairsCanEditEvents: false, cancelAfterStart: false }))
        .ok,
    ).toBe(true);
    expect(await w.settings()).toMatchObject({
      chairsCanEditEvents: false,
      cancelAfterStart: false,
    });
  });

  it("Confirm someone without Change chapter settings is refused and the settings stay off", async () => {
    const w = await world();
    const editor = await w.grantedOnly("edit-all-calendars");
    const r = await w.settingsActions.changeChapterSettings(
      w.db,
      { memberId: editor.id },
      { chairsCanEditEvents: true, cancelAfterStart: true },
    );
    expect(r).toEqual(FORBIDDEN);
    expect(await w.settings()).toMatchObject({
      chairsCanEditEvents: false,
      cancelAfterStart: false,
    });
  });
});

describe("The events switch", () => {
  it("Confirm setting a calendar's editors answers not found while the events switch is off, and the Events settings page belongs to that switch", async () => {
    const w = await world();
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "events"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();

    const who = await w.member();
    const r = await w.calActions.setCalendarEditors(
      w.db,
      { memberId: w.host.id },
      { calendarId: w.meetings.id, editors: [{ memberId: who.id }] },
    );
    expect(r).toMatchObject({ ok: false, error: "not-found" });
    expect(await w.editorRows(w.meetings.id)).toEqual([]);

    const { featureForPath } = await load("@root/server/features/list.ts");
    expect(featureForPath("/settings/chapter/events")).toBe("events");
    expect(
      await w.db
        .select()
        .from(w.s.calendarEditors)
        .where(and(eq(w.s.calendarEditors.calendarId, w.meetings.id))),
    ).toEqual([]);
  });
});
