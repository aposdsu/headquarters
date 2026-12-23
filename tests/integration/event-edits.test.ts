import { eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  asSent,
  asShown,
  catchUpWith,
  samePart,
  VALUES_OF,
  withPart,
  type EventValues,
} from "@/app/(app)/(shell)/events/event-form.tsx";
import { loadFormData } from "@/app/(app)/(shell)/events/form-data.ts";
import {
  changedParts,
  EVENT_PARTS,
  type EventPart,
} from "@/lib/event-changes.ts";
import { deleteCalendar } from "@/server/actions/calendars.ts";
import { createEvent, updateEvent } from "@/server/actions/events.ts";
import {
  createRequirement,
  deleteRequirement,
} from "@/server/actions/requirements.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  calendarAudiences,
  calendars,
  chapterSettings,
  featureSwitches,
  groups,
  members,
  positions,
  terms,
} from "@/server/db/schema.ts";
import { opensUp } from "@/server/event-edits.ts";
import { getEvent } from "@/server/events.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadMemberNames } from "@/server/members/name.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// The real form's values, sent as the form sends them: what it loads has to
// read as unchanged on the server, or a save would undo someone's change.

vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  usePathname: () => "/events",
}));
// Real, except where a test makes it fail.
vi.mock("@/server/members/name.ts", async (original) => {
  const real = await original<typeof import("@/server/members/name.ts")>();
  return { ...real, loadMemberNames: vi.fn(real.loadMemberNames) };
});
// The form's server actions reach the database.
vi.mock("@/app/(app)/(shell)/events/actions", () => ({}));

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;
let time = 0;
const later = () => {
  time += 60_000;
  pinClock(new Date(time));
};

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  t = await createTestDb();
  time = Date.parse("2027-02-10T20:00:00Z");
  later();
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await t.db.insert(chapterSettings).values([
    { name: "timeZone", value: "America/Los_Angeles" },
    { name: "chairCredit", value: "true" },
  ]);
  await t.db.insert(featureSwitches).values(
    ["requirements", "events", "month-calendar", "check-in"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
});
afterEach(async () => {
  unpinClock();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

async function world() {
  const [priya, ben, cam] = await t.db
    .insert(members)
    .values([
      { firstName: "Priya", lastName: "Raman" },
      { firstName: "Ben", lastName: "Okafor" },
      { firstName: "Cam", lastName: "Diaz" },
    ])
    .returning();
  await t.db
    .insert(admins)
    .values([priya, ben].map((m) => ({ memberId: m.id })));
  const as = { memberId: priya.id };
  const requirement = async (name: string, kind: "hours" | "count") => {
    const r = await createRequirement(t.db, as, { name, kind });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.data.id;
  };
  const service = await requirement("Service", "hours");
  const meetings = await requirement("Meetings", "count");
  const other = await requirement("Fundraising", "hours");
  const [group] = await t.db
    .insert(groups)
    .values({ name: "Social committee" })
    .returning();
  const [calendar] = await t.db
    .insert(calendars)
    .values({ name: "Exec board", color: "red" })
    .returning();
  const only = { accountTypeIds: [], groupIds: [group.id], positionIds: [] };
  const made = await createEvent(t.db, as, {
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:30",
    locations: [{ text: "Dock 3", note: "By the gate" }],
    description: "<p>Bring <strong>water</strong> &amp; gloves</p>",
    attendCredit: [
      { requirementId: service, credit: "1h 30m" },
      { requirementId: meetings, credit: "2" },
    ],
    driverCredit: [{ requirementId: service, credit: "45m" }],
    chairIds: [ben.id],
    chairCredits: [{ memberId: ben.id, requirementId: service, amount: 60 }],
    volunteerChairs: 2,
    attendanceLimit: 20,
    signUpsOpen: "2027-02-20T09:00",
    signUpsLock: "2027-03-01T17:00",
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const id = made.data.id;

  /** What the edit page gives this member now, and a way to save from it. */
  const open = async (who: { id: string }) => {
    later();
    const data = await loadFormData(
      t.db,
      await loadAccess(t.db, who.id),
      await getEvent(t.db, id),
    );
    const shown = asShown(data.initial, data.audienceChoices);
    const loaded = { ...asSent(shown, data), at: data.reminderClock.now };
    return (changes: Partial<EventValues>) => {
      later();
      return updateEvent(
        t.db,
        { memberId: who.id },
        { ...asSent({ ...shown, ...changes }, data), id, loaded },
      );
    };
  };
  const read = async () => (await getEvent(t.db, id))!;
  /** What the form shows a member now, and what it sends with it. */
  const form = async (who: { id: string }) => {
    later();
    const data = await loadFormData(
      t.db,
      await loadAccess(t.db, who.id),
      await read(),
    );
    return {
      data,
      values: asShown(data.initial, data.audienceChoices),
      at: data.reminderClock.now,
    };
  };
  /** Limits the event to these groups, then deletes some of them. */
  const limit = async (groupIds: string[], gone: string[]) => {
    const audience = { accountTypeIds: [], groupIds, positionIds: [] };
    const r = await (await open(priya))({ whoCanSee: audience });
    if (!r.ok) throw new Error(JSON.stringify(r));
    await t.db
      .update(groups)
      .set({ deletedAt: new Date(time) })
      .where(inArray(groups.id, gone));
    return audience;
  };
  return {
    id,
    priya,
    ben,
    cam,
    service,
    meetings,
    other,
    calendar,
    only,
    open,
    read,
    limit,
    form,
  };
}

type World = Awaited<ReturnType<typeof world>>;
const at = (date: string, hour: number) => ({ date, time: hour * 60 });

/** For each part of the form: a change to it, another one, and what the second person is told. */
const CHANGES: [
  string,
  (w: World) => Partial<EventValues>,
  (w: World) => Partial<EventValues>,
  string,
][] = [
  [
    "times",
    () => ({ end: at("2027-03-02", 17) }),
    () => ({ start: at("2027-03-02", 13) }),
    "changed it to Tue, Mar 2, 2:00–5:00 PM.",
  ],
  [
    "description",
    () => ({ description: "<p>Bring sunscreen</p>" }),
    () => ({ description: "<p>Bring lunch</p>" }),
    "changed it.",
  ],
  [
    "attendCredit",
    (w) => ({ attendCredit: [{ requirementId: w.service, credit: "2h" }] }),
    (w) => ({ attendCredit: [{ requirementId: w.service, credit: "3h" }] }),
    "changed it to Service 2h.",
  ],
  [
    "driverCredit",
    () => ({ driverCredit: [] }),
    (w) => ({ driverCredit: [{ requirementId: w.meetings, credit: "1" }] }),
    "took it off.",
  ],
  [
    "chairs",
    () => ({ chairIds: [], chairCredits: [] }),
    (w) => ({ chairIds: [w.ben.id, w.priya.id] }),
    "took them off.",
  ],
  [
    "volunteerChairs",
    () => ({ volunteerChairs: null }),
    () => ({ volunteerChairs: 3 }),
    "turned it off.",
  ],
  [
    "signUps",
    () => ({ signUpsOpen: null }),
    () => ({ signUpsLock: at("2027-03-01", 12) }),
    "changed when they open and lock. They're open from the start and lock Mon, Mar 1 at 5:00 PM.",
  ],
  [
    "audience",
    (w) => ({ whoCanSee: w.only }),
    (w) => ({ calendar: w.calendar.id }),
    "changed it. Who can see it: Social committee. Who can sign up: Everyone who can see it. Calendar: Service.",
  ],
  [
    "checkIn",
    () => ({ checkInOpens: "at-start" }),
    () => ({ checkInCloses: "at-end" }),
    "changed when it opens and closes. It opens at the start and closes halfway through.",
  ],
  [
    "reminder",
    () => ({ reminder: "none" }),
    () => ({ reminder: "2-hours-before" }),
    "turned it off.",
  ],
];

/**
 * Two people's changes to each part of the form. Every part has an entry, so a
 * new one can't be left out; null where they can't change it to different
 * values.
 */
const BOTH: Record<
  EventPart,
  ((w: World) => [Partial<EventValues>, Partial<EventValues>]) | null
> = {
  title: () => [{ title: "Harbor cleanup" }, { title: "Park cleanup" }],
  times: () => [
    { end: at("2027-03-02", 17) },
    { start: at("2027-03-02", 13), end: at("2027-03-02", 15) },
  ],
  locations: () => [
    { locations: [{ text: "Annex", note: "" }] },
    { locations: [{ text: "Room 2", note: "Upstairs" }] },
  ],
  description: () => [
    { description: "<p>Bring sunscreen</p>" },
    { description: "<p>Bring lunch</p>" },
  ],
  attendCredit: (w) => [
    { attendCredit: [{ requirementId: w.service, credit: "2h" }] },
    { attendCredit: [{ requirementId: w.service, credit: "3h" }] },
  ],
  driverCredit: (w) => [
    { driverCredit: [] },
    { driverCredit: [{ requirementId: w.meetings, credit: "1" }] },
  ],
  organiser: (w) => [{ organiserId: w.ben.id }, { organiserId: w.cam.id }],
  chairs: (w) => [
    { chairIds: [], chairCredits: [] },
    { chairIds: [w.ben.id, w.priya.id] },
  ],
  volunteerChairs: () => [{ volunteerChairs: null }, { volunteerChairs: 3 }],
  attendanceLimit: () => [{ attendanceLimit: null }, { attendanceLimit: 30 }],
  signUps: () => [{ signUpsOpen: null }, { signUpsLock: at("2027-03-01", 12) }],
  audience: (w) => [{ whoCanSee: w.only }, { calendar: w.calendar.id }],
  checkIn: () => [{ checkInOpens: "at-start" }, { checkInCloses: "at-end" }],
  // On or off: two people who both change it have made the same change.
  typedCode: null,
  reminder: () => [{ reminder: "none" }, { reminder: "2-hours-before" }],
};

it("puts every value on the form in a part, so none can change unnoticed", async () => {
  const w = await world();
  const { data } = await w.form(w.ben);
  expect(Object.values(VALUES_OF).flat().sort()).toEqual(
    Object.keys(data.initial).sort(),
  );
});

describe("a sentence that's hard to make", () => {
  it("says nobody is chosen once a calendar for single members was deleted", async () => {
    const w = await world();
    await t.db
      .insert(calendarAudiences)
      .values({ calendarId: w.calendar.id, memberId: w.cam.id });
    const there = await (await w.open(w.priya))({ calendar: w.calendar.id });
    expect(there, JSON.stringify(there)).toMatchObject({ ok: true });
    const stale = await w.open(w.ben);
    later();
    const gone = await deleteCalendar(
      t.db,
      { memberId: w.priya.id },
      { id: w.calendar.id },
    );
    expect(gone, JSON.stringify(gone)).toMatchObject({ ok: true });
    expect(await stale({ whoCanSee: w.only })).toEqual({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        "changed.audience": [
          "Someone else changed it. Who can see it: nobody chosen. Who can sign up: Everyone who can see it. Calendar: Service.",
        ],
        "by.audience": ["Someone else"],
      },
    });
  });

  it("still refuses with a row when the sentence can't be made", async () => {
    const w = await world();
    const stale = await w.open(w.ben);
    const first = await (await w.open(w.priya))({ title: "Harbor cleanup" });
    expect(first, JSON.stringify(first)).toMatchObject({ ok: true });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(loadMemberNames).mockRejectedValue(new Error("no names"));
    const r = await stale({ title: "Park cleanup" });
    vi.mocked(loadMemberNames).mockReset();
    logged.mockRestore();
    expect(r).toEqual({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        "changed.title": ["it changed after you opened this."],
        "by.title": ["Someone else"],
      },
    });
    expect((await w.read()).title).toBe("Harbor cleanup");
  });
});

describe("choosing between two people's changes", () => {
  /**
   * Ben's save is refused over Priya's, he chooses for every row, and saves
   * again. Returns what each of them had, the rows, and what's saved.
   */
  async function choose(
    w: World,
    theirs: Partial<EventValues>,
    mine: Partial<EventValues>,
    choice: "mine" | "theirs" | "undone",
  ) {
    const opened = await w.form(w.ben);
    const first = await (await w.open(w.priya))(theirs);
    expect(first, JSON.stringify(first)).toMatchObject({ ok: true });

    const typed: EventValues = { ...opened.values, ...mine };
    const save = (values: EventValues, loaded: EventValues) => {
      later();
      return updateEvent(
        t.db,
        { memberId: w.ben.id },
        {
          ...asSent(values, opened.data),
          id: w.id,
          loaded: { ...asSent(loaded, opened.data), at: opened.at },
        },
      );
    };
    const refused = await save(typed, opened.values);
    if (refused.ok || refused.error !== "invalid-input") {
      throw new Error(JSON.stringify(refused));
    }
    const rows = changedParts(refused.fieldErrors).map((c) => c.part);
    const now = (await w.form(w.ben)).values;
    const caught = catchUpWith(typed, opened.values, now, rows);
    let form = caught.fill.reduce((all, p) => withPart(all, now, p), typed);
    let { loaded } = caught;
    for (const part of rows) {
      const before = form;
      if (choice !== "mine") form = withPart(form, now, part);
      if (choice === "undone") form = withPart(form, before, part);
      loaded = withPart(loaded, now, part);
    }
    const saved = await save(form, loaded);
    expect(saved, JSON.stringify(saved)).toMatchObject({ ok: true });
    return { typed, now, rows, stored: (await w.form(w.ben)).values };
  }

  const parts = EVENT_PARTS.filter((part) => BOTH[part]);
  const choices = ["mine", "theirs", "undone"] as const;

  it.each(parts.flatMap((part) => choices.map((c) => [part, c] as const)))(
    "saves what was chosen for %s: %s",
    async (part, choice) => {
      const w = await world();
      const [theirs, mine] = BOTH[part]!(w);
      const { typed, now, rows, stored } = await choose(
        w,
        theirs,
        mine,
        choice,
      );
      expect(rows).toEqual([part]);
      const expected = choice === "theirs" ? now : withPart(now, typed, part);
      // Every other part is as the other person left it.
      for (const p of EVENT_PARTS) {
        expect(samePart(stored, expected, p), p).toBe(true);
      }
      expect(samePart(typed, now, part)).toBe(false);
    },
  );

  it.each(choices)(
    "saves what was chosen for who it's for when only the main requirement was changed: %s",
    async (choice) => {
      const w = await world();
      const credit = [{ requirementId: w.meetings, credit: "2" }];
      const { typed, now, rows, stored } = await choose(
        w,
        { whoCanSee: w.only },
        { attendCredit: credit },
        choice,
      );
      expect(rows).toEqual(["audience"]);
      expect(stored.attendCredit).toEqual(credit);
      expect(stored.whoCanSee).toEqual(
        choice === "theirs" ? w.only : "everyone",
      );
      expect(typed.whoCanSee).toBe("everyone");
      expect(now.whoCanSee).toEqual(w.only);
    },
  );

  it("gives one row, for the credit, when both only changed the main requirement", async () => {
    const w = await world();
    const { rows, stored } = await choose(
      w,
      { attendCredit: [{ requirementId: w.meetings, credit: "2" }] },
      { attendCredit: [{ requirementId: w.other, credit: "1h" }] },
      "mine",
    );
    expect(rows).toEqual(["attendCredit"]);
    expect(stored.attendCredit).toEqual([
      { requirementId: w.other, credit: "1h" },
    ]);
  });
});

describe("the event form's own values", () => {
  it("read as unchanged, so saving the form as it opened changes nothing", async () => {
    const w = await world();
    const before = await w.read();
    const r = await (await w.open(w.ben))({});
    expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
    expect(await w.read()).toEqual(before);
  });

  it.each(CHANGES)(
    "keep someone else's change to %s when only the title is typed over, and are refused when both changed it",
    async (part, theirs, mine, said) => {
      const w = await world();
      const renaming = await w.open(w.ben);
      const clashing = await w.open(w.ben);
      const first = await (await w.open(w.priya))(theirs(w));
      expect(first, JSON.stringify(first)).toMatchObject({ ok: true });

      const now = await w.read();
      expect(await clashing(mine(w))).toEqual({
        ok: false,
        error: "invalid-input",
        fieldErrors: {
          [`changed.${part}`]: [`Priya Raman ${said}`],
          [`by.${part}`]: ["Priya Raman"],
        },
      });
      expect(await w.read()).toEqual(now);

      const r = await renaming({ title: "Harbor cleanup" });
      expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
      expect(await w.read()).toEqual({ ...now, title: "Harbor cleanup" });
    },
  );

  it("say it was their own change, from another window", async () => {
    const w = await world();
    const stale = await w.open(w.ben);
    const first = await (await w.open(w.ben))({ attendanceLimit: 12 });
    expect(first, JSON.stringify(first)).toMatchObject({ ok: true });
    const chairs = await (
      await w.open(w.ben)
    )({ chairIds: [w.priya.id], chairCredits: [] });
    expect(chairs, JSON.stringify(chairs)).toMatchObject({ ok: true });
    expect(
      await stale({ attendanceLimit: 30, chairIds: [], chairCredits: [] }),
    ).toMatchObject({
      fieldErrors: {
        "changed.attendanceLimit": ["You changed it to 12 in another window."],
        "changed.chairs": [
          "You changed the chairs or their credit in another window. They're now Priya Raman.",
        ],
        "by.chairs": ["You"],
      },
    });
  });

  describe("of an event limited to a group deleted since", () => {
    const groupsOf = (...groupIds: string[]) => ({
      accountTypeIds: [],
      groupIds,
      positionIds: [],
    });
    async function limited(all: boolean) {
      const w = await world();
      const [old, other] = await t.db
        .insert(groups)
        .values([{ name: "Old committee" }, { name: "Fundraising" }])
        .returning();
      const live = w.only.groupIds[0]!;
      const audience = await w.limit(all ? [old!.id] : [old!.id, live], [
        old!.id,
      ]);
      return { ...w, live, other: other!.id, audience };
    }
    const cases: [string, boolean][] = [
      ["one of its groups", false],
      ["every one", true],
    ];

    it.each(cases)(
      "leave the limit as it is with %s deleted, and save the rest",
      async (_, all) => {
        const w = await limited(all);
        const r = await (await w.open(w.ben))({ title: "Harbor cleanup" });
        expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
        expect(await w.read()).toMatchObject({
          title: "Harbor cleanup",
          whoCanSee: w.audience,
        });
      },
    );

    it.each(cases)(
      "save a new calendar, then a new choice, with %s deleted",
      async (_, all) => {
        const w = await limited(all);
        const moved = await (await w.open(w.ben))({ calendar: w.calendar.id });
        expect(moved, JSON.stringify(moved)).toMatchObject({ ok: true });
        expect(await w.read()).toMatchObject({
          pickedCalendarId: w.calendar.id,
          whoCanSee: w.audience,
        });
        const chosen = groupsOf(w.live, w.other);
        const r = await (await w.open(w.ben))({ whoCanSee: chosen });
        expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
        expect((await w.read()).whoCanSee).toEqual(chosen);
      },
    );

    it("are still refused over a change someone else really made", async () => {
      const w = await limited(false);
      const stale = await w.open(w.ben);
      const first = await (
        await w.open(w.priya)
      )({ whoCanSee: groupsOf(w.other) });
      expect(first, JSON.stringify(first)).toMatchObject({ ok: true });
      expect(
        await stale({ whoCanSee: groupsOf(w.live, w.other) }),
      ).toMatchObject({
        ok: false,
        fieldErrors: {
          "changed.audience": [expect.stringContaining("Priya Raman changed")],
        },
      });
    });
  });

  describe("of an event limited to something else deleted since", () => {
    const none = { accountTypeIds: [], groupIds: [], positionIds: [] };
    const deletedAt = () => new Date(time);

    it.each(["position", "account type"])(
      "save a new title and then a new choice with a %s deleted",
      async (kind) => {
        const w = await world();
        const live = w.only.groupIds[0]!;
        const [position] = await t.db
          .insert(positions)
          .values({ name: "Old chair", groupId: live })
          .returning();
        const [type] = await t.db
          .insert(accountTypes)
          .values({ name: "Old type", pluralName: "Old types" })
          .returning();
        const limit =
          kind === "position"
            ? { ...none, positionIds: [position!.id] }
            : { ...none, accountTypeIds: [type!.id] };
        const first = await (await w.open(w.priya))({ whoCanSee: limit });
        expect(first, JSON.stringify(first)).toMatchObject({ ok: true });
        if (kind === "position") {
          await t.db.update(positions).set({ deletedAt: deletedAt() });
        } else {
          await t.db
            .update(accountTypes)
            .set({ deletedAt: deletedAt() })
            .where(eq(accountTypes.id, type!.id));
        }

        const renamed = await (await w.open(w.ben))({ title: "Renamed" });
        expect(renamed, JSON.stringify(renamed)).toMatchObject({ ok: true });
        expect(await w.read()).toMatchObject({
          title: "Renamed",
          whoCanSee: limit,
        });
        const chosen = await (await w.open(w.ben))({ whoCanSee: w.only });
        expect(chosen, JSON.stringify(chosen)).toMatchObject({ ok: true });
        expect((await w.read()).whoCanSee).toEqual(w.only);
      },
    );

    it("save a new title and then a new choice with who can sign up deleted", async () => {
      const w = await world();
      const [old] = await t.db
        .insert(groups)
        .values({ name: "Old committee" })
        .returning();
      const limit = { ...none, groupIds: [old!.id] };
      const first = await (await w.open(w.priya))({ whoCanSignUp: limit });
      expect(first, JSON.stringify(first)).toMatchObject({ ok: true });
      await t.db
        .update(groups)
        .set({ deletedAt: deletedAt() })
        .where(eq(groups.id, old!.id));

      const renamed = await (await w.open(w.ben))({ title: "Renamed" });
      expect(renamed, JSON.stringify(renamed)).toMatchObject({ ok: true });
      expect(await w.read()).toMatchObject({
        title: "Renamed",
        whoCanSignUp: limit,
      });
      // Changing who can see it leaves nobody able to sign up, not everybody.
      const seen = await (await w.open(w.ben))({ whoCanSee: w.only });
      expect(seen, JSON.stringify(seen)).toMatchObject({ ok: true });
      expect(await w.read()).toMatchObject({
        whoCanSee: w.only,
        whoCanSignUp: limit,
      });
      const chosen = await (await w.open(w.ben))({ whoCanSignUp: w.only });
      expect(chosen, JSON.stringify(chosen)).toMatchObject({ ok: true });
      expect((await w.read()).whoCanSignUp).toEqual(w.only);
    });
  });

  it("are refused where shorter times rule out check-in someone else changed", async () => {
    const w = await world();
    const stale = await w.open(w.ben);
    const first = await (
      await w.open(w.priya)
    )({ checkInCloses: "1h-before-end" });
    expect(first, JSON.stringify(first)).toMatchObject({ ok: true });
    const before = await w.read();
    const r = await stale({ end: at("2027-03-02", 15), title: "Short one" });
    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(Object.keys((r as { fieldErrors: object }).fieldErrors)).toEqual([
      "checkInCloses",
    ]);
    expect(await w.read()).toEqual(before);
  });

  it("name nobody once a calendar was deleted, which isn't logged under the event", async () => {
    const w = await world();
    const there = await (await w.open(w.priya))({ calendar: w.calendar.id });
    expect(there, JSON.stringify(there)).toMatchObject({ ok: true });
    const stale = await w.open(w.ben);
    const renamed = await (await w.open(w.priya))({ title: "Harbor cleanup" });
    expect(renamed, JSON.stringify(renamed)).toMatchObject({ ok: true });
    later();
    const gone = await deleteCalendar(
      t.db,
      { memberId: w.ben.id },
      { id: w.calendar.id },
    );
    expect(gone, JSON.stringify(gone)).toMatchObject({ ok: true });
    expect(
      await stale({ whoCanSee: w.only, title: "Park cleanup" }),
    ).toMatchObject({
      ok: false,
      fieldErrors: {
        "changed.audience": [expect.stringMatching(/^Someone else changed/)],
        "changed.title": ['Priya Raman changed it to "Harbor cleanup".'],
      },
    });
  });
});

describe("once a requirement was deleted", () => {
  it("nobody is named for the credit, which isn't logged under the event", async () => {
    const w = await world();
    const stale = await w.open(w.ben);
    const renamed = await (await w.open(w.priya))({ title: "Harbor cleanup" });
    expect(renamed, JSON.stringify(renamed)).toMatchObject({ ok: true });
    later();
    const gone = await deleteRequirement(
      t.db,
      { memberId: w.ben.id },
      { id: w.meetings },
    );
    expect(gone, JSON.stringify(gone)).toMatchObject({ ok: true });
    expect(
      await stale({
        attendCredit: [{ requirementId: w.service, credit: "3h" }],
        title: "Park cleanup",
      }),
    ).toMatchObject({
      ok: false,
      fieldErrors: {
        "changed.attendCredit": ["Someone else changed it to Service 1h 30m."],
        "changed.title": ['Priya Raman changed it to "Harbor cleanup".'],
      },
    });
  });
});

describe("what the form takes for a change", () => {
  it("isn't an image link signed again", async () => {
    const w = await world();
    const { initial } = await loadFormData(
      t.db,
      await loadAccess(t.db, w.ben.id),
      await w.read(),
    );
    const image = (link: string, caption: string) => ({
      ...initial,
      description: `<p>Meet here</p><img data-file-id="0b5f3c1e-6a0f-4a52-9d58-3f1f4c1f8a11" src="${link}" data-caption="${caption}">`,
    });
    const shown = image("https://files.example/a?signature=1", "The dock");
    const again = image("https://files.example/a?signature=2", "The dock");
    const other = image("https://files.example/a?signature=2", "The gate");
    expect(samePart(shown, again, "description")).toBe(true);
    expect(samePart(shown, other, "description")).toBe(false);
  });
});

describe("whether an audience opens up", () => {
  const reach = { members: new Map(), groupOf: new Map(), buildsOn: new Map() };
  const types = (...ids: string[]) => ({
    accountTypeIds: ids,
    groupIds: [],
    positionIds: [],
  });
  type Who = Parameters<typeof opensUp>[1];
  const who = (over: Partial<Who> = {}): Who => ({
    whoCanSee: null,
    whoCanSignUp: null,
    calendar: "everyone",
    ...over,
  });
  const some: Who["calendar"] = [
    { accountTypeId: "a", groupId: null, positionId: null, memberId: null },
  ];

  it.each<[string, Who, Who, boolean]>([
    ["from everyone to some", who(), who({ whoCanSee: types("a") }), false],
    ["from some to everyone", who({ whoCanSee: types("a") }), who(), true],
    [
      "to one type more",
      who({ whoCanSee: types("a") }),
      who({ whoCanSee: types("a", "b") }),
      true,
    ],
    [
      "to one type fewer",
      who({ whoCanSee: types("a", "b") }),
      who({ whoCanSee: types("a") }),
      false,
    ],
    [
      "to everyone who can see it signing up",
      who({ whoCanSignUp: types("a") }),
      who(),
      true,
    ],
    [
      "from a private calendar to one for everyone",
      who({ calendar: some }),
      who(),
      true,
    ],
    ["to a private calendar", who(), who({ calendar: some }), false],
  ])("says so going %s", (_, from, to, opens) => {
    expect(opensUp(reach, from, to)).toBe(opens);
  });
});
