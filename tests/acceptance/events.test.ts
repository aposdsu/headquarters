// Acceptance tests for creating and editing an event, server side.
// Vitest + PGlite. The screens are in events.spec.ts (Playwright); with the
// switch off the pages are in events.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts   an "events" entry; featureForPath says "events" for /events/new, /events/{id} and /events/{id}/edit, not for /events
//   server/actions/events.ts  (permission "create-events", feature switch "events")
//     createEvent(db, actor, input) -> data { id }
//     updateEvent(db, actor, { id, ...input })      the organiser, the event's chairs and
//                                                   anyone with "create events" may; others are forbidden
//     volunteerToChair(db, actor, { id })           signs the member up and adds them as a chair
//     input: {
//       title,
//       starts, ends: "YYYY-MM-DDTHH:mm", wall-clock times in the chapter's time zone,
//       allDay?: boolean              (the dates are kept, the times are ignored),
//       repeat?: "none" | Repeat      (below; "none" when a new event leaves it out)
//       applyTo?: "this" | "following" | "all"   (updateEvent only, below)
//       locations?: [{ text, note? }],
//       description?: string          (HTML from the editor),
//       attendCredit: [{ requirementId, credit }]   the first row is the main requirement,
//       runCredit?, driverCredit?: [{ requirementId, credit }],
//       organiserId?: string          (the member creating it when left out),
//       chairIds?: string[],
//       volunteerChairs?: number | null   (room for this many volunteers; null or left out: off)
//     }
//     credit is the text typed in the field ("1h", "0", "2"), read as a requirement's cap is:
//     an hours requirement gives minutes, a count requirement a number.
//   server/events.ts          getEvent(db, id) -> {
//       id, title, starts: Date, ends: Date, allDay, repeat,
//       organiserId, chairIds, signedUpIds, volunteerChairs,
//       locations: [{ text, note, label }]   label: "Zoom" | "Google Meet" | "Microsoft Teams"
//                                            | "Discord" | "Link" for a call link, null for a place,
//       descriptionHtml,
//       mainRequirementId,
//       attendCredit, runCredit, driverCredit: [{ requirementId, amount, main }],
//       whoCanSee: "everyone", whoCanSignUp: "everyone-who-can-see" }
//     (amount in the requirement's unit; main is true on the first attendCredit row only)
//
// Repeating events. Every date of a series is an event of its own, a row in
// the events table with its own id, credit, chairs and sign-up list.
//     Repeat: {
//       every: number,                            1 or more
//       unit: "day" | "week" | "month",
//       days?: ("SU"|"MO"|"TU"|"WE"|"TH"|"FR"|"SA")[],   for weeks
//       monthly?: "day" | "weekday",              for months: "day 16" or "the third Tuesday",
//                                                 both taken from the start date
//       ends: { on: "YYYY-MM-DD" } | { after: number } }  always one of the two;
//                                                 "on" includes that date
//     createEvent with a Repeat makes every date and answers with the first
//     one's id. Each keeps the start's wall-clock time and the event's length.
//     A Repeat with no end is invalid-input, under a field name starting "repeat".
//     updateEvent with applyTo "this" changes that date only, "following" it and
//     the later dates, "all" every date. starts and ends are the edited date's;
//     each changed date takes the time of day and length and keeps its own date.
//     Leaving repeat out of an update leaves the series as it is. Dates keep
//     their ids, so their sign-ups stay.
//   lib/repeat.ts
//     readRepeatRule(rule, timeZone) -> Repeat | null
//       rule is a Google Calendar recurrence line ("RRULE:FREQ=WEEKLY;..."), read
//       with the rrule package. null means HQ can't take the rule, so the form
//       offers its own choices: unreadable, no end, or a repeat the form has no
//       choice for (yearly, hourly, two weekdays of a month).
//
// Field errors the form shows, by field name: title "Add a title.", ends
// "Enter an end time after the start time.", attendCredit "Add a main
// requirement." when there are no rows, and for a row "Choose a requirement."
// or "Enter the credit, or 0." under attendCredit.0.requirementId or
// attendCredit.0.credit (the same for runCredit and driverCredit).
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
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
  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  await insert(s.featureSwitches, { name: "requirements", state: "everyone" });
  await insert(s.featureSwitches, { name: "events", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const reqActions = await load("@root/server/actions/requirements.ts");
  const actions = await load("@root/server/actions/events.ts");
  const { getEvent } = await load("@root/server/events.ts");
  const { getChapterSettings } = await load("@root/server/chapter-settings.ts");
  const { TZDate } = await load("@date-fns/tz");

  const setter = await grantedOnly("set-requirements");
  const requirement = async (name: string, kind = "hours") =>
    (
      await reqActions.createRequirement(
        db,
        { memberId: setter.id },
        { name, kind },
      )
    ).data.id as string;
  const service = await requirement("Service");
  const meetings = await requirement("Meetings", "count");

  const creator = await grantedOnly("create-events");
  const actor = { memberId: creator.id };
  const base = (over: Record<string, unknown> = {}) => ({
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId: service, credit: "2h" }],
    ...over,
  });
  const create = (over: Record<string, unknown> = {}, who = actor) =>
    actions.createEvent(db, who, base(over));
  const timeZone = (await getChapterSettings(db)).timeZone as string;
  /** The instant a wall-clock time is in the chapter's time zone. */
  const at = (wall: string) => {
    const [d, t2] = wall.split("T");
    const [y, mo, da] = d!.split("-").map(Number);
    const [h, mi] = t2!.split(":").map(Number);
    return new Date(new TZDate(y, mo - 1, da, h, mi, 0, timeZone).getTime());
  };

  return {
    ...t,
    s,
    actions,
    member,
    grantedOnly,
    service,
    meetings,
    creator,
    actor,
    base,
    create,
    at,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    get: async (id: string) => (await getEvent(db, id)) as any,
  };
}

// ---- creating ---------------------------------------------------------------

describe("Creating an event", () => {
  it("Confirm an event with a title, times in the chapter's time zone, a location, a description, a main requirement and extra requirements is saved with its creator as organiser", async () => {
    const w = await world();
    const r = await w.create({
      locations: [{ text: "123 Main Street, Springfield, IL 62701" }],
      description: "<p>Bring <strong>water</strong>.</p>",
      attendCredit: [
        { requirementId: w.service, credit: "2h" },
        { requirementId: w.meetings, credit: "0" },
      ],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const e = await w.get(r.data.id);
    expect(e.title).toBe("Beach cleanup");
    expect(e.starts).toEqual(w.at("2027-03-02T14:00"));
    expect(e.ends).toEqual(w.at("2027-03-02T16:00"));
    expect(e.organiserId).toBe(w.creator.id);
    expect(e.mainRequirementId).toBe(w.service);
    expect(e.attendCredit).toEqual([
      { requirementId: w.service, amount: 120, main: true },
      { requirementId: w.meetings, amount: 0, main: false },
    ]);
    expect(e.descriptionHtml).toContain("<strong>water</strong>");
    expect(e.whoCanSee).toBe("everyone");
    expect(e.whoCanSignUp).toBe("everyone-who-can-see");
    expect(e.repeat).toBe("none");
  });

  it("Confirm an address typed in full is kept as typed, with its note", async () => {
    const w = await world();
    const r = await w.create({
      locations: [
        { text: "123 Main Street, Springfield, IL 62701", note: "Drop-off 2" },
      ],
    });
    const e = await w.get(r.data.id);
    expect(e.locations).toEqual([
      {
        text: "123 Main Street, Springfield, IL 62701",
        note: "Drop-off 2",
        label: null,
      },
    ]);
  });

  it("Confirm a pasted meeting link is labelled Zoom, Google Meet, Microsoft Teams, Discord or Link by its kind", async () => {
    const w = await world();
    const links: [string, string][] = [
      ["https://us02web.zoom.us/j/123456789", "Zoom"],
      ["https://meet.google.com/abc-defg-hij", "Google Meet"],
      [
        "https://teams.microsoft.com/l/meetup-join/19%3ameeting",
        "Microsoft Teams",
      ],
      ["https://discord.gg/abcdef", "Discord"],
      ["https://example.com/call/42", "Link"],
    ];
    const r = await w.create({
      locations: links.map(([text]) => ({ text })),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const e = await w.get(r.data.id);
    expect(e.locations.map((l: { label: string }) => l.label)).toEqual(
      links.map(([, label]) => label),
    );
    expect(e.locations.map((l: { text: string }) => l.text)).toEqual(
      links.map(([text]) => text),
    );
  });

  it("Confirm formatting the editor makes is kept, and scripts, event-handler attributes and javascript: links are stripped by the server", async () => {
    const w = await world();
    const good =
      '<h2>Plan</h2><p><strong>b</strong> <em>i</em> <u>u</u> <a href="https://example.com/x">link</a></p>' +
      "<ul><li>one</li></ul><ol><li>two</li></ol>" +
      "<table><tbody><tr><td>cell</td></tr></tbody></table>";
    const bad =
      '<script>alert(1)</script><p onclick="steal()">hi</p>' +
      '<a href="javascript:alert(1)">bad link</a>' +
      '<img src="https://example.com/a.png" onerror="alert(1)">';
    const r = await w.create({ description: good + bad });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const html: string = (await w.get(r.data.id)).descriptionHtml;
    expect(html).toMatch(/<h[1-6]/);
    for (const kept of [
      "<strong>b</strong>",
      "<em>i</em>",
      "<u>u</u>",
      'href="https://example.com/x"',
      "<li>one</li>",
      "<li>two</li>",
      "<ul>",
      "<ol>",
      "<table",
      "<td>cell</td>",
      "<img",
    ]) {
      expect(html, kept).toContain(kept);
    }
    for (const gone of [
      "<script",
      "alert(1)</",
      "onclick",
      "onerror",
      "javascript:",
    ]) {
      expect(html.toLowerCase(), gone).not.toContain(gone);
    }
    expect(html).toContain("hi");
  });

  it("Confirm extra credit for running it and credit for drivers are kept with the event", async () => {
    const w = await world();
    const r = await w.create({
      runCredit: [{ requirementId: w.service, credit: "1h" }],
      driverCredit: [{ requirementId: w.service, credit: "1h" }],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const e = await w.get(r.data.id);
    expect(e.runCredit).toEqual([
      { requirementId: w.service, amount: 60, main: false },
    ]);
    expect(e.driverCredit).toEqual([
      { requirementId: w.service, amount: 60, main: false },
    ]);
  });

  it("Confirm the organiser and event chairs are kept, and an organiser can be someone other than the creator", async () => {
    const w = await world();
    const organiser = await w.member();
    const c1 = await w.member();
    const c2 = await w.member();
    const r = await w.create({
      organiserId: organiser.id,
      chairIds: [c1.id, c2.id],
    });
    const e = await w.get(r.data.id);
    expect(e.organiserId).toBe(organiser.id);
    expect([...e.chairIds].sort()).toEqual([c1.id, c2.id].sort());
  });

  it("Confirm All day keeps the dates and an end before the start is refused with the form's message", async () => {
    const w = await world();
    const allDay = await w.create({
      allDay: true,
      starts: "2027-03-02T00:00",
      ends: "2027-03-03T00:00",
    });
    expect(allDay.ok, JSON.stringify(allDay)).toBe(true);
    expect((await w.get(allDay.data.id)).allDay).toBe(true);

    const bad = await w.create({
      starts: "2027-03-02T14:00",
      ends: "2027-03-02T13:00",
    });
    expect(bad.error).toBe("invalid-input");
    expect(bad.fieldErrors.ends).toEqual([
      "Enter an end time after the start time.",
    ]);
  });
});

describe("What an event needs before it is saved", () => {
  it("Confirm an event without a main requirement can't be saved, and nothing is created", async () => {
    const w = await world();
    const r = await w.create({ attendCredit: [] });
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.attendCredit).toEqual(["Add a main requirement."]);
    const rows = await w.db.select().from(w.s.events);
    expect(rows).toEqual([]);
  });

  it("Confirm a missing title and a credit row with no requirement or no amount show the form's messages, and zero is allowed", async () => {
    const w = await world();
    const noTitle = await w.create({ title: "  " });
    expect(noTitle.fieldErrors.title).toEqual(["Add a title."]);

    const noReq = await w.create({
      attendCredit: [{ requirementId: "", credit: "1h" }],
    });
    expect(noReq.error).toBe("invalid-input");
    expect(noReq.fieldErrors["attendCredit.0.requirementId"]).toEqual([
      "Choose a requirement.",
    ]);

    const noAmount = await w.create({
      attendCredit: [{ requirementId: w.service, credit: "" }],
      runCredit: [{ requirementId: w.service, credit: "" }],
    });
    expect(noAmount.error).toBe("invalid-input");
    expect(noAmount.fieldErrors["attendCredit.0.credit"]).toEqual([
      "Enter the credit, or 0.",
    ]);
    expect(noAmount.fieldErrors["runCredit.0.credit"]).toEqual([
      "Enter the credit, or 0.",
    ]);

    const zero = await w.create({
      attendCredit: [{ requirementId: w.service, credit: "0" }],
    });
    expect(zero.ok, JSON.stringify(zero)).toBe(true);
    expect((await w.get(zero.data.id)).attendCredit[0].amount).toBe(0);
  });
});

// ---- who may, and the switch ------------------------------------------------

describe("Who may create events, and the events switch", () => {
  it("Confirm a member without 'create events' is refused on the server, even with other permissions, and nothing is saved", async () => {
    const w = await world();
    const other = await w.grantedOnly("set-requirements", "create-tasks");
    const r = await w.create({}, { memberId: other.id });
    expect(r).toEqual({ ok: false, error: "forbidden" });
    const plain = await w.member();
    expect(await w.create({}, { memberId: plain.id })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await w.db.select().from(w.s.events)).toEqual([]);
  });

  it("Confirm nobody signed in can create an event", async () => {
    const w = await world();
    const r = await w.actions.createEvent(w.db, null, w.base());
    expect(r.error).toBe("not-signed-in");
  });

  it("Confirm the executive board and the Event organiser role have 'create events' by default", async () => {
    const { PERMISSIONS } = await load("@root/server/permissions/list.ts");
    const p = PERMISSIONS.find(
      (x: { name: string }) => x.name === "create-events",
    );
    expect(p.defaultHolders).toEqual(
      expect.arrayContaining(["executive-board", "event-organiser"]),
    );
  });

  it("Confirm the events switch covers the form and the event pages but not the Events page itself", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    const id = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";
    expect(featureForPath("/events/new")).toBe("events");
    expect(featureForPath(`/events/${id}`)).toBe("events");
    expect(featureForPath(`/events/${id}/edit`)).toBe("events");
    expect(featureForPath("/events")).not.toBe("events");
  });

  it("Confirm every action answers not found while the events switch is off, even for an admin, and nothing changes", async () => {
    const w = await world();
    const made = await w.create();
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(
        (await load("drizzle-orm")).eq(w.s.featureSwitches.name, "events"),
      );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    const who = { memberId: admin.id };
    for (const r of [
      await w.actions.createEvent(w.db, who, w.base({ title: "Mine" })),
      await w.actions.updateEvent(w.db, who, {
        ...w.base({ title: "Mine" }),
        id: made.data.id,
      }),
      await w.actions.volunteerToChair(w.db, who, { id: made.data.id }),
    ]) {
      expect(r.error).toBe("not-found");
    }
    const rows = await w.db.select().from(w.s.events);
    expect(rows).toHaveLength(1);
  });
});

// ---- editing and chairs -----------------------------------------------------

describe("Editing an event and its chairs", () => {
  it("Confirm the organiser and the event's chairs can edit it, and another member can't", async () => {
    const w = await world();
    const chair = await w.member();
    const stranger = await w.member();
    const r = await w.create({ chairIds: [chair.id] });
    const id = r.data.id;

    const byChair = await w.actions.updateEvent(
      w.db,
      { memberId: chair.id },
      { ...w.base({ title: "Renamed by chair", chairIds: [chair.id] }), id },
    );
    expect(byChair.ok, JSON.stringify(byChair)).toBe(true);
    expect((await w.get(id)).title).toBe("Renamed by chair");

    const byOrganiser = await w.actions.updateEvent(w.db, w.actor, {
      ...w.base({ title: "Renamed by organiser", chairIds: [chair.id] }),
      id,
    });
    expect(byOrganiser.ok).toBe(true);

    const byStranger = await w.actions.updateEvent(
      w.db,
      { memberId: stranger.id },
      { ...w.base({ title: "Hijacked" }), id },
    );
    expect(byStranger).toEqual({ ok: false, error: "forbidden" });
    expect((await w.get(id)).title).toBe("Renamed by organiser");
  });

  it("Confirm Edit saves every field again: new title, a removed extra credit row and a changed amount", async () => {
    const w = await world();
    const r = await w.create({
      attendCredit: [
        { requirementId: w.service, credit: "2h" },
        { requirementId: w.meetings, credit: "1" },
      ],
    });
    const id = r.data.id;
    const u = await w.actions.updateEvent(w.db, w.actor, {
      ...w.base({
        title: "Beach cleanup 2",
        attendCredit: [{ requirementId: w.service, credit: "3h" }],
      }),
      id,
    });
    expect(u.ok, JSON.stringify(u)).toBe(true);
    const e = await w.get(id);
    expect(e.title).toBe("Beach cleanup 2");
    expect(e.attendCredit).toEqual([
      { requirementId: w.service, amount: 180, main: true },
    ]);
  });
});

describe("Volunteering to chair", () => {
  it("Confirm a member who volunteers is signed up and added as a chair, and once 2 have volunteered a third is turned away", async () => {
    const w = await world();
    const r = await w.create({ volunteerChairs: 2 });
    const id = r.data.id;
    const [a, b, c] = [await w.member(), await w.member(), await w.member()];
    for (const m of [a, b]) {
      const v = await w.actions.volunteerToChair(
        w.db,
        { memberId: m!.id },
        { id },
      );
      expect(v.ok, JSON.stringify(v)).toBe(true);
    }
    const e = await w.get(id);
    expect(e.chairIds).toEqual(expect.arrayContaining([a!.id, b!.id]));
    expect(e.signedUpIds).toEqual(expect.arrayContaining([a!.id, b!.id]));

    const third = await w.actions.volunteerToChair(
      w.db,
      { memberId: c!.id },
      { id },
    );
    expect(third.ok).toBe(false);
    const after = await w.get(id);
    expect(after.chairIds).not.toContain(c!.id);
    expect(after.signedUpIds).not.toContain(c!.id);
  });

  it("Confirm volunteering is refused when the event doesn't let members volunteer", async () => {
    const w = await world();
    const r = await w.create();
    const m = await w.member();
    const v = await w.actions.volunteerToChair(
      w.db,
      { memberId: m.id },
      { id: r.data.id },
    );
    expect(v.ok).toBe(false);
    expect((await w.get(r.data.id)).chairIds).not.toContain(m.id);
  });
});

// ---- signing up and cancelling ------------------------------------------------
//
// The interface these tests build to (written before any code):
//   server/actions/events.ts  (permission "any-member", feature switch "events")
//     signUpForEvent(db, actor, { id, note? })   puts the member on the event's list with their note
//     cancelEventSignUp(db, actor, { id })       marks them cancelled; the row stays on the list
//   server/events.ts getEvent(...).signUps: [{ memberId, note: string | null, cancelled: boolean }]
//     one entry per person who ever signed up, cancelled ones included, in the order they signed up.
//   A refusal is { ok: false, error: "invalid-input" } with the words in fieldErrors:
//     locked: a message with "locked" in it; not open yet: a message with "open" and the day it
//     opens in the chapter's time zone, written "Mar 1".

const messages = (r: { fieldErrors?: Record<string, string[]> }) =>
  Object.values(r.fieldErrors ?? {})
    .flat()
    .join(" ");

describe("Signing up and cancelling", () => {
  it("Confirm a member who signs up while sign-ups are open is on the event's list with their note", async () => {
    const w = await world();
    const { id } = (await w.create()).data;
    const m = await w.member();
    const r = await w.actions.signUpForEvent(
      w.db,
      { memberId: m.id },
      { id, note: "Bringing two friends" },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const entry = (await w.get(id)).signUps.find(
      (s: { memberId: string }) => s.memberId === m.id,
    );
    expect(entry).toMatchObject({
      note: "Bringing two friends",
      cancelled: false,
    });
  });

  it("Confirm a member can sign up with no note", async () => {
    const w = await world();
    const { id } = (await w.create()).data;
    const m = await w.member();
    const r = await w.actions.signUpForEvent(w.db, { memberId: m.id }, { id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const entry = (await w.get(id)).signUps.find(
      (s: { memberId: string }) => s.memberId === m.id,
    );
    expect(entry).toMatchObject({ note: null, cancelled: false });
  });

  it("Confirm a member who cancels before sign-ups lock is marked cancelled and stays on the list", async () => {
    const w = await world();
    const { id } = (await w.create({ signUpsLock: "2027-02-12T12:00" })).data;
    const m = await w.member();
    const other = await w.member();
    for (const who of [m, other]) {
      await w.actions.signUpForEvent(w.db, { memberId: who.id }, { id });
    }
    const r = await w.actions.cancelEventSignUp(
      w.db,
      { memberId: m.id },
      { id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const list = (await w.get(id)).signUps as {
      memberId: string;
      cancelled: boolean;
    }[];
    expect(list.map((s) => s.memberId).sort()).toEqual([m.id, other.id].sort());
    expect(list.find((s) => s.memberId === m.id)!.cancelled).toBe(true);
    expect(list.find((s) => s.memberId === other.id)!.cancelled).toBe(false);
  });

  it("Confirm nobody is deleted: no sign-up row is removed when a member cancels", async () => {
    const w = await world();
    const { id } = (await w.create()).data;
    const m = await w.member();
    await w.actions.signUpForEvent(w.db, { memberId: m.id }, { id });
    await w.actions.cancelEventSignUp(w.db, { memberId: m.id }, { id });
    const rows = await w.db.select().from(w.s.eventSignUps);
    expect(
      rows.filter((r: { memberId: string }) => r.memberId === m.id),
    ).toHaveLength(1);
  });

  it("Confirm once sign-ups have locked, signing up and cancelling are refused and say sign-ups are locked", async () => {
    const w = await world();
    // Locks tomorrow; the clock then moves past it.
    const { id } = (await w.create({ signUpsLock: "2027-02-11T12:00" })).data;
    const early = await w.member();
    const late = await w.member();
    await w.actions.signUpForEvent(w.db, { memberId: early.id }, { id });

    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-02-12T20:00:00Z"),
    );
    const signUp = await w.actions.signUpForEvent(
      w.db,
      { memberId: late.id },
      { id },
    );
    expect(signUp.ok).toBe(false);
    expect(signUp.error).toBe("invalid-input");
    expect(messages(signUp)).toMatch(/locked/i);

    const cancel = await w.actions.cancelEventSignUp(
      w.db,
      { memberId: early.id },
      { id },
    );
    expect(cancel.ok).toBe(false);
    expect(cancel.error).toBe("invalid-input");
    expect(messages(cancel)).toMatch(/locked/i);

    const list = (await w.get(id)).signUps as {
      memberId: string;
      cancelled: boolean;
    }[];
    expect(list.map((s) => s.memberId)).toEqual([early.id]);
    expect(list[0]!.cancelled).toBe(false);
  });

  it("Confirm before sign-ups open, signing up is refused and says when they open", async () => {
    const w = await world();
    const { id } = (await w.create({ signUpsOpen: "2027-03-01T09:00" })).data;
    const m = await w.member();
    const r = await w.actions.signUpForEvent(w.db, { memberId: m.id }, { id });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(messages(r)).toMatch(/open/i);
    expect(messages(r)).toContain("Mar 1");
    expect((await w.get(id)).signUps).toHaveLength(0);
  });

  it("Confirm signing up and cancelling are not found while the events switch is off", async () => {
    const w = await world();
    const { id } = (await w.create()).data;
    const m = await w.member();
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(
        (await load("drizzle-orm")).eq(w.s.featureSwitches.name, "events"),
      );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const a = await w.actions.signUpForEvent(w.db, { memberId: m.id }, { id });
    const b = await w.actions.cancelEventSignUp(
      w.db,
      { memberId: m.id },
      { id },
    );
    expect(a).toMatchObject({ ok: false, error: "not-found" });
    expect(b).toMatchObject({ ok: false, error: "not-found" });
  });
});

// ---- who can see and sign up ------------------------------------------------
//
// The interface these tests build to (written before any code):
//   createEvent / updateEvent input:
//     whoCanSee?:     "everyone" | Audience          ("everyone" when left out)
//     whoCanSignUp?:  "everyone-who-can-see" | Audience   (that when left out)
//     Audience = { accountTypeIds?, groupIds?, positionIds?: string[] }
//       any mix; it reaches a member with a chosen account type this term, a
//       position in a chosen group this term, or a chosen position this term.
//   getEvent(db, id) returns whoCanSee and whoCanSignUp in those same shapes
//     (an Audience comes back with all three lists, empty ones included).
//   A sign-up audience reaching someone outside who can see the event is
//     refused with { ok: false, error: "invalid-input" } and a message on the
//     field whoCanSignUp that includes "can't see this event".
//   signUpForEvent: an event the member can't see answers "not-found"; one they
//     can see but may not sign up for answers "forbidden". Both leave the list alone.
//   updateEvent narrowing who can sign up leaves everyone already signed up on
//     the list (they keep their spot until the organiser takes them off).
//   search(db, access, { q, types, sort?, status?, date?, calendar? }): the
//     events finder returns only events the member may see, title as `label`,
//     upcoming ones first (soonest first), then past ones (most recent first),
//     in groups whose `total` counts the same events. `date` is the Search
//     page's address value: "30d" (the last 30 days), "term" (this term) or
//     "last-term"; it keeps events that start within it.

async function audienceWorld() {
  const w = await world();
  const { search } = await load("@root/server/search.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");
  const term = (await w.db.select().from(w.s.terms))[0] as { id: string };
  const accountType = async (name: string) =>
    (
      await w.db
        .insert(w.s.accountTypes)
        .values({ name, pluralName: `${name}s` })
        .returning()
    )[0].id as string;
  const memberOf = async (typeId: string) => {
    const m = await w.member();
    await w.db.insert(w.s.memberAccountTypes).values({
      memberId: m.id,
      termId: term.id,
      accountTypeId: typeId,
    });
    return m;
  };
  const groupWith = async (name: string) => {
    const [g] = await w.db.insert(w.s.groups).values({ name }).returning();
    const [p] = await w.db
      .insert(w.s.positions)
      .values({ groupId: g.id, name: `${name} chair` })
      .returning();
    const m = await w.member();
    await w.db
      .insert(w.s.positionHolders)
      .values({ positionId: p.id, memberId: m.id, termId: term.id });
    return { groupId: g.id as string, positionId: p.id as string, member: m };
  };
  const find = async (
    who: { id: string },
    q: string,
    more: Record<string, unknown> = {},
  ) => {
    const groups = await search(w.db, await loadAccess(w.db, who.id), {
      q,
      types: ["events"],
      ...more,
    });
    return groups[0] as { total: number; rows: { label: string }[] };
  };
  return { ...w, term, accountType, memberOf, groupWith, find };
}

describe("Who can see and sign up for an event", () => {
  it("Confirm an event is saved for any mix of account types, groups and positions, and reads back as chosen", async () => {
    const w = await audienceWorld();
    const active = await w.accountType("Active");
    const committee = await w.groupWith("Service Committee");
    const r = await w.create({
      whoCanSee: {
        accountTypeIds: [active],
        groupIds: [committee.groupId],
      },
      whoCanSignUp: { positionIds: [committee.positionId] },
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const event = await w.get(r.data.id);
    expect(event.whoCanSee).toEqual({
      accountTypeIds: [active],
      groupIds: [committee.groupId],
      positionIds: [],
    });
    expect(event.whoCanSignUp).toEqual({
      accountTypeIds: [],
      groupIds: [],
      positionIds: [committee.positionId],
    });
  });

  it("Confirm an audience that reaches someone outside who can see the event is refused and names the problem on who can sign up", async () => {
    const w = await audienceWorld();
    const active = await w.accountType("Active");
    const pnm = await w.accountType("Potential New Member");
    const r = await w.create({
      whoCanSee: { accountTypeIds: [active] },
      whoCanSignUp: { accountTypeIds: [pnm] },
    });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors?.whoCanSignUp?.join(" ")).toMatch(
      /can't see this event/,
    );
    expect(await w.db.select().from(w.s.events)).toHaveLength(0);
  });

  it("Confirm a member outside the audience gets no event in search, no count, and a member inside does", async () => {
    const w = await audienceWorld();
    const active = await w.accountType("Active");
    const pnm = await w.accountType("Potential New Member");
    const committee = await w.groupWith("Service Committee");
    await w.create({
      title: "Budget meeting",
      whoCanSee: { accountTypeIds: [active], groupIds: [committee.groupId] },
    });
    const anActive = await w.memberOf(active);
    const aPnm = await w.memberOf(pnm);

    const hidden = await w.find(aPnm, "budget");
    expect(hidden.total).toBe(0);
    expect(hidden.rows).toEqual([]);
    expect(JSON.stringify(hidden)).not.toContain("Budget meeting");

    expect((await w.find(anActive, "budget")).rows.map((x) => x.label)).toEqual(
      ["Budget meeting"],
    );
    expect(
      (await w.find(committee.member, "budget")).rows.map((x) => x.label),
    ).toEqual(["Budget meeting"]);
  });

  it("Confirm an event open to the whole chapter shows in search for any member", async () => {
    const w = await audienceWorld();
    await w.create({ title: "Budget picnic" });
    const anyone = await w.memberOf(await w.accountType("Alum"));
    expect((await w.find(anyone, "budget")).total).toBe(1);
  });

  it("Confirm search lists upcoming events soonest first, then past events most recent first", async () => {
    const w = await audienceWorld();
    const make = (title: string, day: string) =>
      w.create({ title, starts: `${day}T14:00`, ends: `${day}T16:00` });
    await make("Budget past older", "2027-01-20");
    await make("Budget upcoming later", "2027-04-01");
    await make("Budget past recent", "2027-02-01");
    await make("Budget upcoming soon", "2027-03-02");
    const anyone = await w.member();
    const found = await w.find(anyone, "budget");
    expect(found.rows.map((x) => x.label)).toEqual([
      "Budget upcoming soon",
      "Budget upcoming later",
      "Budget past recent",
      "Budget past older",
    ]);
    expect(found.total).toBe(4);
  });

  it("Confirm the Date filter keeps only events in this term or last term", async () => {
    const w = await audienceWorld();
    await w.db.insert(w.s.terms).values({
      name: "Fall 2026",
      startsOn: "2026-08-24",
      endsOn: "2026-12-18",
    });
    const make = (title: string, day: string) =>
      w.create({ title, starts: `${day}T14:00`, ends: `${day}T16:00` });
    await make("Budget this term", "2027-03-02");
    await make("Budget last term", "2026-10-01");
    await make("Budget way back", "2025-10-01");
    const anyone = await w.member();
    const titles = async (date: string) =>
      (await w.find(anyone, "budget", { date })).rows.map((x) => x.label);
    expect(await titles("term")).toEqual(["Budget this term"]);
    expect(await titles("last-term")).toEqual(["Budget last term"]);
    expect(await titles("30d")).not.toContain("Budget way back");
    expect(await titles("30d")).not.toContain("Budget last term");
  });

  it("Confirm a member who can see an event but isn't in who can sign up is refused on the server, and the list stays as it was", async () => {
    const w = await audienceWorld();
    const pnm = await w.accountType("Potential New Member");
    const active = await w.accountType("Active");
    const { id } = (
      await w.create({
        whoCanSee: "everyone",
        whoCanSignUp: { accountTypeIds: [pnm] },
      })
    ).data;
    const anActive = await w.memberOf(active);
    const aPnm = await w.memberOf(pnm);

    const refused = await w.actions.signUpForEvent(
      w.db,
      { memberId: anActive.id },
      { id },
    );
    expect(refused).toMatchObject({ ok: false, error: "forbidden" });
    expect((await w.get(id)).signUps).toHaveLength(0);

    const allowed = await w.actions.signUpForEvent(
      w.db,
      { memberId: aPnm.id },
      { id },
    );
    expect(allowed.ok, JSON.stringify(allowed)).toBe(true);
    expect((await w.get(id)).signedUpIds).toEqual([aPnm.id]);
  });

  it("Confirm a member who can't see an event can't sign up for it, and it answers not found", async () => {
    const w = await audienceWorld();
    const active = await w.accountType("Active");
    const pnm = await w.accountType("Potential New Member");
    const { id } = (await w.create({ whoCanSee: { accountTypeIds: [active] } }))
      .data;
    const aPnm = await w.memberOf(pnm);
    const r = await w.actions.signUpForEvent(
      w.db,
      { memberId: aPnm.id },
      { id },
    );
    expect(r).toMatchObject({ ok: false, error: "not-found" });
    expect((await w.get(id)).signUps).toHaveLength(0);
  });

  it("Confirm any member can sign up for an event open to the whole chapter", async () => {
    const w = await audienceWorld();
    const { id } = (await w.create()).data;
    const anyone = await w.memberOf(await w.accountType("Alum"));
    const r = await w.actions.signUpForEvent(
      w.db,
      { memberId: anyone.id },
      { id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it("Confirm narrowing who can sign up keeps everyone already on the list on it, not cancelled", async () => {
    const w = await audienceWorld();
    const active = await w.accountType("Active");
    const pnm = await w.accountType("Potential New Member");
    const { id } = (await w.create()).data;
    const anActive = await w.memberOf(active);
    const aPnm = await w.memberOf(pnm);
    for (const who of [anActive, aPnm]) {
      await w.actions.signUpForEvent(w.db, { memberId: who.id }, { id });
    }
    const r = await w.actions.updateEvent(w.db, w.actor, {
      id,
      ...w.base({ whoCanSignUp: { accountTypeIds: [active] } }),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const event = await w.get(id);
    expect(event.whoCanSignUp.accountTypeIds).toEqual([active]);
    expect(event.signedUpIds.sort()).toEqual([anActive.id, aPnm.id].sort());
  });

  it("Confirm the Calendar filter shows an event under the calendar chosen for it, and not under its main requirement's calendar", async () => {
    const w = await audienceWorld();
    const [meetings] = await w.db
      .insert(w.s.calendars)
      .values({ name: "Meetings", color: "blue" })
      .returning();
    const [serviceCalendar] = await w.db
      .select()
      .from(w.s.calendars)
      .where(eq(w.s.calendars.requirementId, w.service));
    expect(
      serviceCalendar,
      "the Service requirement has a calendar",
    ).toBeTruthy();
    const made = await w.create({
      title: "Budget chosen calendar",
      calendarId: meetings.id,
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const anyone = await w.member();
    const titles = async (calendar: string) =>
      (await w.find(anyone, "budget", { calendar })).rows.map((x) => x.label);
    expect(await titles(meetings.id)).toEqual(["Budget chosen calendar"]);
    expect(await titles(serviceCalendar.id)).toEqual([]);
  });

  it("Confirm the Calendar filter shows an event with no calendar chosen under its main requirement's calendar only", async () => {
    const w = await audienceWorld();
    const [other] = await w.db
      .insert(w.s.calendars)
      .values({ name: "Meetings", color: "blue" })
      .returning();
    const [serviceCalendar] = await w.db
      .select()
      .from(w.s.calendars)
      .where(eq(w.s.calendars.requirementId, w.service));
    expect(
      serviceCalendar,
      "the Service requirement has a calendar",
    ).toBeTruthy();
    await w.create({ title: "Budget default calendar" });
    const anyone = await w.member();
    const titles = async (calendar: string) =>
      (await w.find(anyone, "budget", { calendar })).rows.map((x) => x.label);
    expect(await titles(serviceCalendar.id)).toEqual([
      "Budget default calendar",
    ]);
    expect(await titles(other.id)).toEqual([]);
  });

  it("Confirm an audience naming an account type, group or position that doesn't exist is refused as not found and nothing is saved", async () => {
    const w = await audienceWorld();
    const gone = "00000000-0000-4000-8000-000000000000";
    for (const audience of [
      { accountTypeIds: [gone] },
      { groupIds: [gone] },
      { positionIds: [gone] },
    ]) {
      const seeing = await w.create({ whoCanSee: audience });
      expect(seeing).toMatchObject({ ok: false, error: "not-found" });
      const signing = await w.create({ whoCanSignUp: audience });
      expect(signing).toMatchObject({ ok: false, error: "not-found" });
    }
    expect(await w.db.select().from(w.s.events)).toHaveLength(0);
  });
});

// A group or position that was removed stays in the database marked deleted
// (deleted_at set), so a form opened before the removal can still send it. It
// counts as gone: the save is refused as invalid-input with a message on the
// audience's own field, and a removed group is never kept in an event's audience.
describe("An audience with a removed group or position", () => {
  type Which = "whoCanSee" | "whoCanSignUp";

  /** An event that already has a saved audience, and a group made to be removed after the form loaded. */
  async function removable() {
    const w = await audienceWorld();
    const active = await w.accountType("Active");
    const kept = await w.groupWith("Kept committee");
    const doomed = await w.groupWith("Doomed committee");
    const made = await w.create({
      whoCanSee: { accountTypeIds: [active], groupIds: [kept.groupId] },
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const id = made.data.id as string;
    const savedBefore = await w.get(id);
    const removeGroup = (groupId: string) =>
      w.db
        .update(w.s.groups)
        .set({ deletedAt: new Date() })
        .where(eq(w.s.groups.id, groupId));
    const removePosition = (positionId: string) =>
      w.db
        .update(w.s.positions)
        .set({ deletedAt: new Date() })
        .where(eq(w.s.positions.id, positionId));
    const update = (audience: Record<string, unknown>) =>
      w.actions.updateEvent(w.db, w.actor, {
        ...w.base({ title: "Renamed beach cleanup" }),
        id,
        ...audience,
      });
    const unchanged = async () => {
      const now = await w.get(id);
      expect(now.title).toBe(savedBefore.title);
      expect(now.whoCanSee).toEqual(savedBefore.whoCanSee);
      expect(now.whoCanSignUp).toEqual(savedBefore.whoCanSignUp);
    };
    return {
      w,
      active,
      kept,
      doomed,
      id,
      removeGroup,
      removePosition,
      update,
      unchanged,
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const refused = (r: any, field: Which) => {
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors?.[field]?.length).toBeGreaterThan(0);
  };

  it("Confirm saving an event with a group that was removed after the form loaded is refused on that field and leaves the saved audience unchanged", async () => {
    const x = await removable();
    await x.removeGroup(x.doomed.groupId);
    for (const field of ["whoCanSee", "whoCanSignUp"] as const) {
      refused(
        await x.update({ [field]: { groupIds: [x.doomed.groupId] } }),
        field,
      );
      await x.unchanged();
    }
    // A removed group mixed in with live choices still refuses the whole save.
    refused(
      await x.update({
        whoCanSee: {
          accountTypeIds: [x.active],
          groupIds: [x.kept.groupId, x.doomed.groupId],
        },
      }),
      "whoCanSee",
    );
    await x.unchanged();
  });

  it("Confirm creating an event with a group that was removed after the form loaded is refused on that field and no event is made", async () => {
    const x = await removable();
    await x.removeGroup(x.doomed.groupId);
    const before = (await x.w.db.select().from(x.w.s.events)).length;
    for (const field of ["whoCanSee", "whoCanSignUp"] as const) {
      refused(
        await x.w.create({
          title: "Never made",
          [field]: { groupIds: [x.doomed.groupId] },
        }),
        field,
      );
    }
    expect(await x.w.db.select().from(x.w.s.events)).toHaveLength(before);
  });

  it("Confirm a position of a removed group and a removed position are refused the same way for create and edit", async () => {
    const x = await removable();
    const inDeletedGroup = await x.w.groupWith("Gone with its group");
    const removedPosition = await x.w.groupWith("Position removed alone");
    await x.removeGroup(inDeletedGroup.groupId);
    await x.removePosition(removedPosition.positionId);
    for (const positionId of [
      inDeletedGroup.positionId,
      removedPosition.positionId,
    ]) {
      for (const field of ["whoCanSee", "whoCanSignUp"] as const) {
        const audience = { [field]: { positionIds: [positionId] } };
        refused(await x.update(audience), field);
        await x.unchanged();
        refused(await x.w.create({ title: "Never made", ...audience }), field);
      }
    }
    expect(await x.w.db.select().from(x.w.s.events)).toHaveLength(1);
  });

  it("Confirm a group that is still there saves, for create and edit, and reads back as chosen", async () => {
    const x = await removable();
    const live = await x.w.groupWith("Still here");
    const edited = await x.update({
      whoCanSee: { groupIds: [live.groupId] },
      whoCanSignUp: { positionIds: [live.positionId] },
    });
    expect(edited.ok, JSON.stringify(edited)).toBe(true);
    expect((await x.w.get(x.id)).whoCanSee).toEqual({
      accountTypeIds: [],
      groupIds: [live.groupId],
      positionIds: [],
    });
    const made = await x.w.create({
      title: "Live audience",
      whoCanSee: { groupIds: [live.groupId] },
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    expect((await x.w.get(made.data.id)).whoCanSee.groupIds).toEqual([
      live.groupId,
    ]);
  });

  it("Confirm a group removed after it was saved in an event's audience is refused when the event is saved again with it, and chosen again without it saves", async () => {
    const x = await removable();
    await x.removeGroup(x.kept.groupId);
    const same = await x.update({
      whoCanSee: { accountTypeIds: [x.active], groupIds: [x.kept.groupId] },
    });
    refused(same, "whoCanSee");
    await x.unchanged();
    const without = await x.update({
      whoCanSee: { accountTypeIds: [x.active] },
    });
    expect(without.ok, JSON.stringify(without)).toBe(true);
    expect((await x.w.get(x.id)).whoCanSee.groupIds).toEqual([]);
  });
});

// ---- submitting attendance ----------------------------------------------------
//
// The interface these tests build to (written before any code):
//   server/actions/events.ts  (permission "any-member", feature switch "events")
//     submitAttendance(db, actor, { id, summary }) or (db, actor, { id, arrived, left })
//       arrived and left: "HH:mm" wall-clock times in the chapter's time zone.
//       For a member signed up and not cancelled, from the moment the event ends
//       until it's closed. Sending again replaces what they sent.
//   server/events.ts getEvent(...).attendance: [{ memberId, summary, arrived, left }]
//     what the closer reads: one entry per member who sent attendance, with null
//     for the form they didn't use.
//   events.closedAt (nullable timestamp with time zone): set once the event is closed.

/** A Beach cleanup (Mar 2, 2 to 4 PM) with one member on its list, the clock then moved past its end. */
async function ended(over: Record<string, unknown> = {}) {
  const w = await world();
  const { id } = (await w.create(over)).data;
  const m = await w.member();
  await w.actions.signUpForEvent(w.db, { memberId: m.id }, { id });
  const { pinClock } = await load("@root/server/clock.ts");
  pinClock(w.at("2027-03-03T12:00"));
  const send = (input: Record<string, unknown>, who = m) =>
    w.actions.submitAttendance(w.db, { memberId: who.id }, { id, ...input });
  const sent = async () => (await w.get(id)).attendance;
  const close = async () => {
    const { eq } = await load("drizzle-orm");
    await w.db
      .update(w.s.events)
      .set({ closedAt: w.at("2027-03-03T13:00") })
      .where(eq(w.s.events.id, id));
  };
  return { w, id, m, send, sent, close, pinClock };
}

const summaryOf = (memberId: string, summary: string) => ({
  memberId,
  summary,
  arrived: null,
  left: null,
});
const timesOf = (memberId: string, arrived: string, left: string) => ({
  memberId,
  summary: null,
  arrived,
  left,
});

describe("Submitting attendance", () => {
  it("Confirm a member on an event's list submits a short summary, or their start and end times, and it waits for the closer", async () => {
    const t = await ended();
    const { eq } = await load("drizzle-orm");
    const other = await t.w.member();
    await t.w.db
      .insert(t.w.s.eventSignUps)
      .values({ eventId: t.id, memberId: other.id });
    expect(await t.sent()).toEqual([]);

    const a = await t.send({ summary: "Came at 10 and sorted cans" });
    expect(a.ok, JSON.stringify(a)).toBe(true);
    const b = await t.send({ arrived: "14:15", left: "15:45" }, other);
    expect(b.ok, JSON.stringify(b)).toBe(true);

    const list = await t.sent();
    expect(list).toHaveLength(2);
    expect(list).toEqual(
      expect.arrayContaining([
        summaryOf(t.m.id, "Came at 10 and sorted cans"),
        timesOf(other.id, "14:15", "15:45"),
      ]),
    );
    const [event] = await t.w.db
      .select()
      .from(t.w.s.events)
      .where(eq(t.w.s.events.id, t.id));
    expect(event.closedAt).toBeNull();
  });

  it("Confirm a member who never signed up, or who cancelled, is refused and nothing is saved, even the organiser", async () => {
    const w = await world();
    const { id } = (await w.create()).data;
    const onList = await w.member();
    const cancelled = await w.member();
    const never = await w.member();
    for (const m of [onList, cancelled]) {
      await w.actions.signUpForEvent(w.db, { memberId: m.id }, { id });
    }
    await w.actions.cancelEventSignUp(w.db, { memberId: cancelled.id }, { id });
    (await load("@root/server/clock.ts")).pinClock(w.at("2027-03-03T12:00"));
    const send = (memberId: string) =>
      w.actions.submitAttendance(w.db, { memberId }, { id, summary: "Helped" });

    for (const memberId of [never.id, cancelled.id, w.creator.id]) {
      expect((await send(memberId)).ok).toBe(false);
    }
    expect((await w.get(id)).attendance).toEqual([]);
    // The same send from a member on the list goes through.
    const ok = await send(onList.id);
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect((await w.get(id)).attendance).toEqual([
      summaryOf(onList.id, "Helped"),
    ]);
  });

  it("Confirm attendance is refused until the event ends and taken from that moment, by the chapter's time zone", async () => {
    const w = await world();
    await w.db
      .insert(w.s.chapterSettings)
      .values({ name: "timeZone", value: "America/Los_Angeles" });
    // 3 to 5 PM in Los Angeles is Mar 2 23:00 to Mar 3 01:00 in UTC.
    const { id } = (
      await w.create({ starts: "2027-03-02T15:00", ends: "2027-03-02T17:00" })
    ).data;
    const m = await w.member();
    await w.actions.signUpForEvent(w.db, { memberId: m.id }, { id });
    const { pinClock } = await load("@root/server/clock.ts");
    const send = (input: Record<string, unknown>) =>
      w.actions.submitAttendance(w.db, { memberId: m.id }, { id, ...input });

    pinClock(new Date("2027-03-03T00:59:00Z"));
    const early = await send({ summary: "Helped" });
    expect(early.ok).toBe(false);
    expect(early.error).toBe("invalid-input");
    expect((await w.get(id)).attendance).toEqual([]);

    pinClock(new Date("2027-03-03T01:00:00Z"));
    // One date in the chapter's time zone, so leaving before arriving is wrong.
    const backwards = await send({ arrived: "15:00", left: "10:00" });
    expect(messages(backwards)).toContain(
      "Enter a time you left after the time you arrived.",
    );
    const onTime = await send({ arrived: "15:00", left: "17:00" });
    expect(onTime.ok, JSON.stringify(onTime)).toBe(true);
  });

  it("Confirm a leaving time at or before the arrival time is refused with the form's message and nothing changes, all-day events included", async () => {
    for (const over of [
      {},
      {
        allDay: true,
        starts: "2027-03-02T00:00",
        ends: "2027-03-02T00:00",
      },
    ]) {
      const t = await ended(over);
      const first = await t.send({ arrived: "14:00", left: "16:00" });
      expect(first.ok, JSON.stringify(first)).toBe(true);
      for (const left of ["13:00", "14:00"]) {
        const r = await t.send({ arrived: "14:00", left });
        expect(r.ok).toBe(false);
        expect(r.error).toBe("invalid-input");
        expect(messages(r)).toContain(
          "Enter a time you left after the time you arrived.",
        );
      }
      expect(await t.sent()).toEqual([timesOf(t.m.id, "14:00", "16:00")]);
    }
  });

  it("Confirm on an event that runs past midnight a leaving time earlier on the clock than the arrival is taken", async () => {
    const t = await ended({
      starts: "2027-03-02T22:00",
      ends: "2027-03-03T01:00",
    });
    const r = await t.send({ arrived: "22:00", left: "00:45" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await t.sent()).toEqual([timesOf(t.m.id, "22:00", "00:45")]);
  });

  it("Confirm attendance is either a summary or both times, never both kinds or neither", async () => {
    const t = await ended();
    for (const input of [
      { summary: "Helped", arrived: "14:00", left: "16:00" },
      {},
      { summary: "   " },
      { arrived: "14:00" },
      { left: "16:00" },
    ]) {
      const r = await t.send(input);
      expect(r.error, JSON.stringify(input)).toBe("invalid-input");
    }
    expect(await t.sent()).toEqual([]);
    const ok = await t.send({ summary: "Helped" });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
  });

  it("Confirm a member who edits their attendance before the event closes leaves only the latest version for the closer", async () => {
    const t = await ended();
    for (const [input, expected] of [
      [{ summary: "Came at 10" }, summaryOf(t.m.id, "Came at 10")],
      [{ summary: "Came at 11" }, summaryOf(t.m.id, "Came at 11")],
      [{ arrived: "14:30", left: "15:30" }, timesOf(t.m.id, "14:30", "15:30")],
      [{ summary: "Stayed all day" }, summaryOf(t.m.id, "Stayed all day")],
    ] as const) {
      const r = await t.send(input);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(await t.sent()).toEqual([expected]);
    }
  });

  it("Confirm on a closed event sending or changing attendance is refused, says it's closed and keeps what was there", async () => {
    const t = await ended();
    const late = await t.w.member();
    await t.w.db
      .insert(t.w.s.eventSignUps)
      .values({ eventId: t.id, memberId: late.id });
    const before = await t.send({ summary: "Came at 10" });
    expect(before.ok, JSON.stringify(before)).toBe(true);
    await t.close();

    for (const r of [
      await t.send({ summary: "Changed my mind" }),
      await t.send({ arrived: "14:00", left: "16:00" }, late),
    ]) {
      expect(r.ok).toBe(false);
      expect(r.error).toBe("invalid-input");
      expect(messages(r)).toMatch(/closed/i);
    }
    expect(await t.sent()).toEqual([summaryOf(t.m.id, "Came at 10")]);
  });

  it("Confirm saved attendance never creates credit by itself, first sent or changed", async () => {
    const t = await ended();
    for (const input of [
      { summary: "Came at 10" },
      { arrived: "14:00", left: "16:00" },
    ]) {
      const r = await t.send(input);
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    expect(await t.sent()).toHaveLength(1);
    expect(await t.w.db.select().from(t.w.s.credits)).toEqual([]);
  });

  it("Confirm nobody signed in can't submit attendance, and it is not found while the events switch is off", async () => {
    const t = await ended();
    const anon = await t.w.actions.submitAttendance(t.w.db, null, {
      id: t.id,
      summary: "Helped",
    });
    expect(anon.error).toBe("not-signed-in");

    const { eq } = await load("drizzle-orm");
    await t.w.db
      .update(t.w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(t.w.s.featureSwitches.name, "events"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(await t.send({ summary: "Helped" })).toMatchObject({
      ok: false,
      error: "not-found",
    });
  });
});

// ---- attendance limits ------------------------------------------------------
//
// An event's attendanceLimit (null = no limit) caps how many members are on the
// list: signUpForEvent refuses with a field error "" saying the event is full,
// a cancelled sign-up frees its spot, and two members racing for the last spot
// get exactly one success. Guests are counted by a later feature.

describe("Attendance limits", () => {
  const fullMessage = /full/i;

  /** Signs `count` new members up, so the event has that many on its list. */
  async function fillWith(
    w: Awaited<ReturnType<typeof world>>,
    id: string,
    count: number,
  ) {
    for (let i = 0; i < count; i++) {
      const m = await w.member();
      const r = await w.actions.signUpForEvent(
        w.db,
        { memberId: m.id },
        { id },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
  }

  it("Confirm with a limit of 10 and 10 signed up, an 11th member is refused, told the event is full, and is not on the list", async () => {
    const w = await world();
    const { id } = (await w.create({ attendanceLimit: 10 })).data;
    await fillWith(w, id, 10);

    const eleventh = await w.member();
    const r = await w.actions.signUpForEvent(
      w.db,
      { memberId: eleventh.id },
      { id },
    );
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(messages(r)).toMatch(fullMessage);

    const list = (await w.get(id)).signUps as { memberId: string }[];
    expect(list).toHaveLength(10);
    expect(list.map((s) => s.memberId)).not.toContain(eleventh.id);
  });

  it("Confirm an event with no limit takes sign-ups without end, and the last spot under a limit is still given", async () => {
    const w = await world();
    const open = (await w.create({ attendanceLimit: null })).data.id;
    await fillWith(w, open, 12);

    const capped = (await w.create({ attendanceLimit: 3 })).data.id;
    await fillWith(w, capped, 3);
    expect(((await w.get(capped)).signUps as unknown[]).length).toBe(3);
  });

  it("Confirm a member already on a full event's list who signs up again is not refused and keeps their note", async () => {
    const w = await world();
    const { id } = (await w.create({ attendanceLimit: 2 })).data;
    const mine = await w.member();
    await w.actions.signUpForEvent(
      w.db,
      { memberId: mine.id },
      { id, note: "Bringing snacks" },
    );
    await fillWith(w, id, 1);

    // Already on the list, so signing up again is still a harmless no-op, not "full".
    const again = await w.actions.signUpForEvent(
      w.db,
      { memberId: mine.id },
      { id },
    );
    expect(again.ok, JSON.stringify(again)).toBe(true);
    const entry = (await w.get(id)).signUps.find(
      (s: { memberId: string }) => s.memberId === mine.id,
    );
    expect(entry).toMatchObject({ note: "Bringing snacks", cancelled: false });
  });

  it("Confirm two members who both submit for the last spot at the same moment get exactly one spot and the other is told the event is full", async () => {
    const w = await world();
    const { id } = (await w.create({ attendanceLimit: 3 })).data;
    await fillWith(w, id, 2);
    const a = await w.member();
    const b = await w.member();

    const results = await Promise.all(
      [a, b].map((m) =>
        w.actions.signUpForEvent(w.db, { memberId: m.id }, { id }),
      ),
    );
    expect(results.filter((r: { ok: boolean }) => r.ok)).toHaveLength(1);
    const refused = results.find((r: { ok: boolean }) => !r.ok);
    expect(messages(refused)).toMatch(fullMessage);
    const list = (await w.get(id)).signUps as {
      memberId: string;
      cancelled: boolean;
    }[];
    expect(list.filter((s) => !s.cancelled)).toHaveLength(3);
  });

  it("Confirm a member who cancels from a full event frees the spot, and the next member can sign up", async () => {
    const w = await world();
    const { id } = (await w.create({ attendanceLimit: 2 })).data;
    const first = await w.member();
    const second = await w.member();
    const next = await w.member();
    for (const m of [first, second]) {
      await w.actions.signUpForEvent(w.db, { memberId: m.id }, { id });
    }
    const refused = await w.actions.signUpForEvent(
      w.db,
      { memberId: next.id },
      { id },
    );
    expect(refused.ok).toBe(false);

    const cancel = await w.actions.cancelEventSignUp(
      w.db,
      { memberId: first.id },
      { id },
    );
    expect(cancel.ok, JSON.stringify(cancel)).toBe(true);

    const taken = await w.actions.signUpForEvent(
      w.db,
      { memberId: next.id },
      { id },
    );
    expect(taken.ok, JSON.stringify(taken)).toBe(true);

    // Full again: the cancelled member can't take their old spot back.
    const back = await w.actions.signUpForEvent(
      w.db,
      { memberId: first.id },
      { id },
    );
    expect(back.ok).toBe(false);
    expect(messages(back)).toMatch(fullMessage);
    const active = (
      (await w.get(id)).signUps as {
        memberId: string;
        cancelled: boolean;
      }[]
    )
      .filter((s) => !s.cancelled)
      .map((s) => s.memberId)
      .sort();
    expect(active).toEqual([second.id, next.id].sort());
  });

  it("Confirm raising the limit on a full event opens a spot for the next member", async () => {
    const w = await world();
    const { id } = (await w.create({ attendanceLimit: 1 })).data;
    const a = await w.member();
    const b = await w.member();
    await w.actions.signUpForEvent(w.db, { memberId: a.id }, { id });
    expect(
      (await w.actions.signUpForEvent(w.db, { memberId: b.id }, { id })).ok,
    ).toBe(false);

    const update = await w.actions.updateEvent(w.db, w.actor, {
      id,
      ...w.base({ attendanceLimit: 2 }),
    });
    expect(update.ok, JSON.stringify(update)).toBe(true);
    const r = await w.actions.signUpForEvent(w.db, { memberId: b.id }, { id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });
});

// ---- repeating events --------------------------------------------------------

describe("Repeating events", () => {
  const ZONE = "America/Los_Angeles";

  async function seriesWorld() {
    const w = await world();
    await w.db
      .insert(w.s.chapterSettings)
      .values({ name: "timeZone", value: ZONE });
    const { formatChapterTime } = await load("@root/server/chapter-time.ts");
    const local = (d: Date): string =>
      formatChapterTime(d, ZONE, "yyyy-MM-dd'T'HH:mm");
    /** Every saved event, in date order. */
    const all = async () =>
      (
        (await w.db.select().from(w.s.events)) as {
          id: string;
          startsAt: Date;
          endsAt: Date;
        }[]
      ).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    const starts = async () => (await all()).map((e) => local(e.startsAt));
    const series = async (repeat: object, over: object = {}) => {
      const r = await w.create({
        starts: "2027-03-02T18:00",
        ends: "2027-03-02T20:00",
        repeat,
        ...over,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return r.data.id as string;
    };
    return { ...w, local, all, starts, series };
  }

  const weekly = (ends: object) => ({
    every: 1,
    unit: "week",
    days: ["TU"],
    ends,
  });

  it("Confirm an event repeated weekly on Tuesdays until a date becomes one event each Tuesday, ending on that date", async () => {
    const w = await seriesWorld();
    const first = await w.series(weekly({ on: "2027-03-30" }));
    expect(await w.starts()).toEqual(
      ["03-02", "03-09", "03-16", "03-23", "03-30"].map(
        (d) => `2027-${d}T18:00`,
      ),
    );
    const rows = await w.all();
    expect(rows[0]!.id).toBe(first);
    for (const row of rows) {
      expect(row.endsAt.getTime() - row.startsAt.getTime()).toBe(7_200_000);
      const e = await w.get(row.id);
      expect(e.title).toBe("Beach cleanup");
      expect(e.attendCredit).toEqual([
        { requirementId: w.service, amount: 120, main: true },
      ]);
    }
  });

  it("Confirm a repeating event with no end is refused and nothing is saved, because every series ends", async () => {
    const w = await seriesWorld();
    for (const repeat of [
      { every: 1, unit: "week", days: ["TU"] },
      weekly({}),
      { every: 1, unit: "week", days: ["TU"], ends: "never" },
    ]) {
      const r = await w.create({ repeat });
      expect(r.error, JSON.stringify(repeat)).toBe("invalid-input");
      expect(Object.keys(r.fieldErrors).join()).toMatch(/^repeat/);
    }
    expect(await w.all()).toEqual([]);
    // The same repeat with an end is saved, so the end is what was missing.
    await w.series(weekly({ after: 2 }));
    expect(await w.all()).toHaveLength(2);
  });

  it.each([
    [
      "every day, after 4 events",
      { every: 1, unit: "day", ends: { after: 4 } },
      "2027-03-02",
      ["03-02", "03-03", "03-04", "03-05"],
    ],
    [
      "every 2 weeks on Tuesday and Thursday, after 5 events",
      { every: 2, unit: "week", days: ["TU", "TH"], ends: { after: 5 } },
      "2027-03-02",
      ["03-02", "03-04", "03-16", "03-18", "03-30"],
    ],
    [
      "every month on the third Tuesday",
      { every: 1, unit: "month", monthly: "weekday", ends: { after: 3 } },
      "2027-03-16",
      ["03-16", "04-20", "05-18"],
    ],
    [
      "every month on day 16",
      { every: 1, unit: "month", monthly: "day", ends: { after: 3 } },
      "2027-03-16",
      ["03-16", "04-16", "05-16"],
    ],
  ])(
    "Confirm repeating %s makes exactly those dates",
    async (_name, repeat, start, dates) => {
      const w = await seriesWorld();
      await w.series(repeat, {
        starts: `${start}T18:00`,
        ends: `${start}T20:00`,
      });
      expect(await w.starts()).toEqual(dates.map((d) => `2027-${d}T18:00`));
    },
  );

  it("Confirm a weekly series across the start or end of daylight saving time keeps each event's local start time", async () => {
    for (const [dates, offsets] of [
      // Clocks go forward on March 14, 2027 and back on November 7.
      [
        ["2027-03-02", "2027-03-09", "2027-03-16", "2027-03-23"],
        [8, 8, 7, 7],
      ],
      [
        ["2027-10-26", "2027-11-02", "2027-11-09", "2027-11-16"],
        [7, 7, 8, 8],
      ],
    ] as const) {
      const w = await seriesWorld();
      await w.series(weekly({ after: 4 }), {
        starts: `${dates[0]}T18:00`,
        ends: `${dates[0]}T20:00`,
      });
      const rows = await w.all();
      expect(rows.map((r) => w.local(r.startsAt))).toEqual(
        dates.map((d) => `${d}T18:00`),
      );
      expect(rows.map((r) => w.local(r.endsAt))).toEqual(
        dates.map((d) => `${d}T20:00`),
      );
      // The same local time is a different instant on each side of the change.
      expect(
        rows.map((r) => (r.startsAt.getUTCHours() + 24 - 18) % 24),
      ).toEqual([...offsets]);
    }
  });

  const DATES = ["2027-03-02", "2027-03-09", "2027-03-16", "2027-03-23"];

  /** Four Tuesdays, and a change to the time, location, credit, chairs and limit. */
  async function changing() {
    const w = await seriesWorld();
    await w.series(weekly({ after: 4 }), {
      locations: [{ text: "Room 1" }],
    });
    const ids = (await w.all()).map((e) => e.id);
    expect(ids).toHaveLength(4);
    const chair = await w.member();
    const snapshot = async () =>
      Promise.all(
        ids.map(async (id) => {
          const e = await w.get(id);
          return {
            title: e.title,
            starts: w.local(e.starts),
            ends: w.local(e.ends),
            locations: e.locations.map((l: { text: string }) => l.text),
            attendCredit: e.attendCredit,
            chairIds: e.chairIds,
            attendanceLimit: e.attendanceLimit,
          };
        }),
      );
    const change = async (index: number, applyTo: string) => {
      const r = await w.actions.updateEvent(w.db, w.actor, {
        ...w.base({
          title: "Harbor cleanup",
          starts: `${DATES[index]}T19:00`,
          ends: `${DATES[index]}T21:30`,
          locations: [{ text: "Dock 3" }],
          attendCredit: [{ requirementId: w.meetings, credit: "1" }],
          chairIds: [chair.id],
          attendanceLimit: 12,
        }),
        id: ids[index],
        applyTo,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    };
    const changed = (index: number) => ({
      title: "Harbor cleanup",
      starts: `${DATES[index]}T19:00`,
      ends: `${DATES[index]}T21:30`,
      locations: ["Dock 3"],
      attendCredit: [{ requirementId: w.meetings, amount: 1, main: true }],
      chairIds: [chair.id],
      attendanceLimit: 12,
    });
    return { ...w, ids, snapshot, change, changed };
  }

  it("Confirm a change saved for This event changes that date of the series and no other", async () => {
    const w = await changing();
    const before = await w.snapshot();
    await w.change(1, "this");
    expect(await w.snapshot()).toEqual([
      before[0],
      w.changed(1),
      before[2],
      before[3],
    ]);
  });

  it("Confirm a change saved for This and following events changes that date and the later ones, each keeping its own date", async () => {
    const w = await changing();
    const before = await w.snapshot();
    await w.change(2, "following");
    expect(await w.snapshot()).toEqual([
      before[0],
      before[1],
      w.changed(2),
      w.changed(3),
    ]);
  });

  it("Confirm a change saved for All events changes every date, each keeping its own date and its sign-ups", async () => {
    const w = await changing();
    const member = await w.member();
    const signed = await w.actions.signUpForEvent(
      w.db,
      { memberId: member.id },
      { id: w.ids[2] },
    );
    expect(signed.ok, JSON.stringify(signed)).toBe(true);
    await w.change(1, "all");
    expect(await w.snapshot()).toEqual([0, 1, 2, 3].map(w.changed));
    expect((await w.get(w.ids[2]!)).signedUpIds).toEqual([member.id]);
  });

  it("Confirm a Google Calendar repeat rule the event form can express is read with rrule into that repeat", async () => {
    const pkg = (await load("@root/package.json")).default;
    expect(pkg.dependencies.rrule, "the rrule package").toBeTruthy();
    const { readRepeatRule } = await load("@root/lib/repeat.ts");
    const read = (rule: string) => readRepeatRule(rule, ZONE);

    // Google writes the end as a UTC instant: 06:59:59Z is still May 6 here.
    expect(
      read("RRULE:FREQ=WEEKLY;WKST=SU;UNTIL=20270507T065959Z;BYDAY=TU"),
    ).toMatchObject({
      every: 1,
      unit: "week",
      days: ["TU"],
      ends: { on: "2027-05-06" },
    });
    expect(
      read("RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=6;BYDAY=TU,TH"),
    ).toMatchObject({
      every: 2,
      unit: "week",
      days: ["TU", "TH"],
      ends: { after: 6 },
    });
    expect(read("RRULE:FREQ=DAILY;COUNT=5")).toMatchObject({
      every: 1,
      unit: "day",
      ends: { after: 5 },
    });
    expect(read("RRULE:FREQ=MONTHLY;BYDAY=3TU;COUNT=4")).toMatchObject({
      every: 1,
      unit: "month",
      monthly: "weekday",
      ends: { after: 4 },
    });
    expect(read("RRULE:FREQ=MONTHLY;BYMONTHDAY=16;COUNT=3")).toMatchObject({
      every: 1,
      unit: "month",
      monthly: "day",
      ends: { after: 3 },
    });
  });

  it("Confirm a Google Calendar repeat rule HQ can't take falls back to the event form's own choices", async () => {
    const { readRepeatRule } = await load("@root/lib/repeat.ts");
    for (const rule of [
      "RRULE:FREQ=YEARLY;COUNT=3",
      "RRULE:FREQ=HOURLY;COUNT=3",
      "RRULE:FREQ=MONTHLY;BYDAY=1TU,3TU;COUNT=4",
      "RRULE:FREQ=WEEKLY;BYDAY=TU", // no end
      "RRULE:FREQ=SOMETIMES",
      "not a rule",
      "",
    ]) {
      expect(readRepeatRule(rule, ZONE), rule).toBeNull();
    }
  });
});
