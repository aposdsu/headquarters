// Acceptance tests for creating and editing an event, server side.
// Vitest + PGlite. The screens are in events.spec.ts (Playwright); with the
// switch off the pages are in events.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts   an "events" entry; featureForPath says "events" for /events/new, /events/{id} and /events/{id}/edit, not for /events
//   server/actions/events.ts  (permission "edit-all-calendars", feature switch "events")
//     createEvent(db, actor, input) -> data { id }
//     updateEvent(db, actor, { id, ...input })      the organiser, the event's chairs and
//                                                   anyone with Edit all calendars may; others are forbidden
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
// Cancelling and deleting an event (all behind the "events" switch):
//   server/actions/events.ts
//     cancelEvent(db, actor, { id, applyTo?: "this"|"following"|"all", message? })
//         action "events.cancel" -> data { id, title, cancelled: number }
//         Permission as updateEvent's: the organiser, the event's chairs and anyone
//         with Edit all calendars; for a series every date in scope must allow it,
//         or it is forbidden and nothing changes. `message` is optional, trimmed,
//         null when empty. It marks each date in scope that isn't cancelled yet
//         (`cancelled` is how many it marked; a repeat marks none, changes
//         nothing, writes no audit entry and queues nothing). The event stays,
//         with who cancelled it, when and the message. One outbox row for the
//         whole action (its handler is registered in server/jobs/handlers.ts) that
//         emails everyone signed up (cancelled sign-ups don't count) through
//         sendEmails, one email per person naming each of their cancelled dates,
//         with a step per person named `email:<member id>`. The subject for one
//         date is "Cancelled: <title>, <Tue, Mar 2>"; the text has the title, each
//         date as "Tue, Mar 2" and the message. No in-app notification.
//         A cancelled event refuses signUpForEvent, cancelEventSignUp,
//         saveSignUpNote and volunteerToChair with invalid-input.
//     describeEventDelete(db, actor, { id, applyTo? })  (a defineRead, same permission)
//         -> data { events: number, members: number, files: number,
//         googleCalendars: string[] }: the dates in scope, the distinct members
//         signed up to them (cancelled sign-ups not counted), the stored files
//         belonging to them that aren't deleted, and the distinct names of the
//         calendars (calendars.name, found through calendars.googleCalendarId =
//         google_event_copies.googleCalendarId) that hold a Google copy of any
//         date in scope; [] when no date has a copy. Changes nothing.
//     deleteEvent(db, actor, { id, applyTo? })  action "events.delete"
//         -> data { id, title, deleted: number }. Removes each date in scope with
//         its sign-ups, credit and chairs, and marks its stored files deleted. Each
//         member signed up (not a cancelled sign-up) gets sendNotification(...) in
//         category "events", kind "event-deleted", icon "trash-2", no link, text
//         "<Title> on <Tue, Mar 2> was deleted. You're no longer signed up." (the
//         title bold), key `event-deleted:<event id>:<member id>`. It passes
//         `email: { subject }` too, so a member whose email choice for that kind
//         is on gets a "notification-email" outbox row and one whose choice is
//         off doesn't.
//   server/actions/check-in.ts
//     scanCheckIn answers "closed" for a cancelled event, whatever its window,
//         and neither checks the member in nor signs them up (check-in.test.ts).
//   server/progress.ts
//     memberProgress's signedUp leaves out cancelled events (member-progress.test.ts).
//   server/events.ts
//     EventDetail.cancelled: null | { at: Date, byId: string | null, message: string | null }
//     countsTowardProgress: a SQL condition on the events table that is false for
//         a cancelled event; progress code puts it in its `where`.
//
// Field errors the form shows, by field name: title "Add a title.", ends
// "Enter an end time after the start time.", attendCredit "Add a main
// requirement." when there are no rows, and for a row "Choose a requirement."
// or "Enter the credit, or 0." under attendCredit.0.requirementId or
// attendCredit.0.credit (the same for runCredit and driverCredit).
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { readMessage } from "../support/mail-reading.ts";
import { createFakeR2 } from "./support/fake-r2.ts";
import { acceptInvitation } from "./accept-invitation.ts";
import { accountSetting } from "../support/google-accounts.ts";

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
    }).then((m) => acceptInvitation(db, m));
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

  const creator = await grantedOnly("edit-all-calendars");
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
  it("Confirm a member without 'edit all calendars' is refused on the server, even with other permissions, and nothing is saved", async () => {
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

  it("Confirm the executive board and the Event organiser role have 'edit all calendars' by default", async () => {
    const { PERMISSIONS } = await load("@root/server/permissions/list.ts");
    const p = PERMISSIONS.find(
      (x: { name: string }) => x.name === "edit-all-calendars",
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
  it("Confirm, with the chapter allowing it, the organiser and the event's chairs can edit it, and another member can't", async () => {
    const w = await world();
    const boss = await w.grantedOnly("change-chapter-settings");
    const allowed = await (
      await load("@root/server/actions/chapter-settings.ts")
    ).changeChapterSettings(
      w.db,
      { memberId: boss.id },
      {
        chairsCanEditEvents: true,
      },
    );
    expect(allowed.ok, JSON.stringify(allowed)).toBe(true);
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

  it("Confirm signing up again with another note saves it, and signing up again without one leaves it", async () => {
    const w = await world();
    const { id } = (await w.create()).data;
    const m = await w.member();
    const signUp = async (note?: string) => {
      const r = await w.actions.signUpForEvent(
        w.db,
        { memberId: m.id },
        note === undefined ? { id } : { id, note },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return (await w.get(id)).signUps.filter(
        (s: { memberId: string }) => s.memberId === m.id,
      );
    };

    await signUp("Bringing two friends");
    expect(await signUp("Bringing three friends")).toMatchObject([
      { note: "Bringing three friends", cancelled: false },
    ]);
    expect(await signUp()).toMatchObject([
      { note: "Bringing three friends", cancelled: false },
    ]);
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
      .values({ name: `Meetings ${randomUUID()}`, color: "blue" })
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
      .values({ name: `Meetings ${randomUUID()}`, color: "blue" })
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

// ---- cancelling and deleting ------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any */
const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SENDING = "notifications@example.test";
const SERIES_ZONE = "America/Los_Angeles";
const MAIL_ENV = [
  "BETTER_AUTH_URL",
  "GOOGLE_SENDING_ACCOUNT",
  "GOOGLE_INTERNAL_CLIENT_ID",
  "GOOGLE_INTERNAL_CLIENT_SECRET",
] as const;

// The first test pays for loading the real handlers and Google client, which
// takes well over the default 30 seconds on a slow machine.
describe("Cancelling and deleting an event", { timeout: 120_000 }, () => {
  // The real handlers read Google's settings from the environment and call the
  // global fetch, so both are set up here and put back after.
  let savedMailEnv: Record<string, string | undefined> = {};
  beforeEach(() => {
    savedMailEnv = Object.fromEntries(MAIL_ENV.map((k) => [k, process.env[k]]));
    process.env.BETTER_AUTH_URL = "https://hq.example.test";
    process.env.GOOGLE_INTERNAL_CLIENT_ID = "internal-client-id";
    process.env.GOOGLE_INTERNAL_CLIENT_SECRET = "internal-client-secret";
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const k of MAIL_ENV) {
      if (savedMailEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedMailEnv[k];
    }
    try {
      (await load("@root/server/storage/client.ts")).resetStorage();
    } catch {
      /* the test itself reports the missing module */
    }
  });

  type Person = { id: string; email: string };

  /** The events world, plus Gmail (fake), R2 (fake) and the chapter's sender. */
  async function lifeWorld() {
    const w = await world();
    const { db, s } = w;
    const clock = await load("@root/server/clock.ts");
    const storage = await load("@root/server/storage/client.ts");
    storage.setStorage(createFakeR2({ now: () => clock.now() }).storage);
    const outbox = await load("@root/server/jobs/outbox.ts");
    const real = await load("@root/server/jobs/handlers.ts");
    const { changeChapterSettings } = await load(
      "@root/server/actions/chapter-settings.ts",
    );

    await db
      .insert(s.chapterSettings)
      .values({ name: "timeZone", value: SERIES_ZONE });
    const admin = await w.member();
    await db.insert(s.admins).values({ memberId: admin.id });
    const changed = await changeChapterSettings(
      db,
      { memberId: admin.id },
      {
        name: "APO",
        contactEmail: "contact@example.test",
        senderName: null,
      },
    );
    expect(changed.ok, JSON.stringify(changed)).toBe(true);
    Object.assign(
      process.env,
      accountSetting("sending", SENDING, "1//0g-refresh-token"),
    );

    const google = createFakeGoogle();
    const ok = { status: 200, json: { id: "msg-1", threadId: "t-1" } };
    google.respond(SEND, ok);
    // The messages Gmail accepted, in order (a refused call isn't in it).
    const delivered: ReturnType<typeof readMessage>[] = [];
    vi.stubGlobal("fetch", async (url: any, init?: RequestInit) => {
      const res = await google.fetch(url, init);
      if (String(url) === SEND && res.status === 200) {
        delivered.push(readMessage(init?.body as string));
      }
      return res;
    });

    // Setting the chapter up queued and logged things; the tests count only their own.
    await db.delete(s.outbox);
    await db.delete(s.auditLog);

    const person = async () => (await w.member()) as Person;
    const crowd = async (n: number) => {
      const people = (await db
        .insert(s.members)
        .values(
          Array.from({ length: n }, (_, i) => ({
            firstName: "Bulk",
            lastName: `Guest${i}`,
            email: `bulk${i}@example.test`,
          })),
        )
        .returning()) as Person[];
      for (const person of people) await acceptInvitation(db, person);
      return people;
    };
    const signUp = (eventId: string, memberIds: string[]) =>
      memberIds.length
        ? db
            .insert(s.eventSignUps)
            .values(memberIds.map((memberId) => ({ eventId, memberId })))
        : Promise.resolve();
    const dropSignUp = (eventId: string, memberId: string) =>
      db
        .update(s.eventSignUps)
        .set({ cancelledAt: PINNED })
        .where(
          and(
            eq(s.eventSignUps.eventId, eventId),
            eq(s.eventSignUps.memberId, memberId),
          ),
        );
    const addFile = async (
      eventId: string,
      over: Record<string, unknown> = {},
    ) =>
      (
        await db
          .insert(s.storedFiles)
          .values({
            key: `files/${randomUUID()}`,
            bucket: "hq-test-private",
            kind: "event-file",
            size: 1000,
            contentType: "image/png",
            uploadedBy: w.creator.id,
            confirmedAt: PINNED,
            belongsToType: "event",
            belongsToId: eventId,
            ...over,
          })
          .returning()
      )[0] as { id: string };
    const fileRow = async (id: string) =>
      (
        await db.select().from(s.storedFiles).where(eq(s.storedFiles.id, id))
      )[0] as any;

    const as = (m: { id: string }) => ({ memberId: m.id });
    // An event with participants needs a reason to be cancelled; tests that
    // aren't about the reason get one, unless they pass the message themselves.
    const cancel = (who: { id: string } | null, input: object) =>
      w.actions.cancelEvent(db, who && as(who), {
        message: "Called off",
        ...input,
      });
    const remove = (who: { id: string } | null, input: object) =>
      w.actions.deleteEvent(db, who && as(who), input);
    const describe_ = (who: { id: string } | null, input: object) =>
      w.actions.describeEventDelete(db, who && as(who), input);
    const deliver = () => outbox.processOutbox(db, real.handlers);
    const allOutboxRows = async () =>
      (await db.select().from(s.outbox)) as {
        key: string;
        kind: string;
        payload: any;
        doneAt: Date | null;
        doneSteps: string[];
      }[];
    // Only the cancel emails' rows: creating and deleting events queue
    // calendar rows of their own, which these tests don't count.
    const outboxRows = async () =>
      (await allOutboxRows()).filter((r) => r.kind === "event-cancelled-email");
    /**
     * The Google copy rows queued for an event: one each time it is made,
     * changed or deleted, while Google's calendars are on (a switch with no
     * row counts as on in tests).
     */
    const syncRows = async (eventId: string) =>
      (await allOutboxRows()).filter(
        (r) => r.kind === "google-event" && r.payload.eventId === eventId,
      );
    const calendarsOff = async () => {
      await db
        .insert(s.featureSwitches)
        .values({ name: "google-calendars", state: "off" });
      (await load("@root/server/features/check.ts")).clearSwitchCache();
    };
    const audits = async (action: string) =>
      ((await db.select().from(s.auditLog)) as any[]).filter(
        (a) => a.action === action,
      );
    const notifications = async () =>
      (await db.select().from(s.notifications)) as any[];
    const eventRows = async (ids: string[]) =>
      (await db
        .select()
        .from(s.events)
        .where(inArray(s.events.id, ids))) as any[];
    const signUpRows = async (id: string) =>
      (await db
        .select()
        .from(s.eventSignUps)
        .where(eq(s.eventSignUps.eventId, id))) as any[];
    /** Three Tuesdays, Mar 2, 9 and 16, in date order. */
    const series = async () => {
      const r = await w.create({
        starts: "2027-03-02T18:00",
        ends: "2027-03-02T20:00",
        repeat: {
          every: 1,
          unit: "week",
          days: ["TU"],
          ends: { after: 3 },
        },
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      // Only this series' dates, so it can be made more than once.
      const { seriesId } = await w.get(r.data.id);
      const rows = (
        (await db
          .select()
          .from(s.events)
          .where(eq(s.events.seriesId, seriesId))) as {
          id: string;
          startsAt: Date;
        }[]
      ).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
      expect(rows).toHaveLength(3);
      return rows.map((e) => e.id);
    };
    /** Which of these events are cancelled, as sorted ids. */
    const cancelledIn = async (ids: string[]) => {
      const out: string[] = [];
      for (const id of ids) if ((await w.get(id))?.cancelled) out.push(id);
      return out.sort();
    };
    const switchOff = async () => {
      await db
        .update(s.featureSwitches)
        .set({ state: "off" })
        .where(eq(s.featureSwitches.name, "events"));
      (await load("@root/server/features/check.ts")).clearSwitchCache();
    };

    // An event's organiser and chairs edit it only while the chapter allows it.
    const allowChairs = async () => {
      const r = await changeChapterSettings(
        db,
        { memberId: admin.id },
        { chairsCanEditEvents: true },
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
    };

    return {
      ...w,
      allowChairs,
      google,
      ok,
      delivered,
      person,
      crowd,
      signUp,
      dropSignUp,
      addFile,
      fileRow,
      as,
      cancel,
      remove,
      describe_,
      deliver,
      allOutboxRows,
      outboxRows,
      syncRows,
      calendarsOff,
      audits,
      notifications,
      eventRows,
      signUpRows,
      series,
      cancelledIn,
      switchOff,
    };
  }

  const mailTo = (
    mails: ReturnType<typeof readMessage>[],
    p: { email: string },
  ) => mails.filter((m) => m.to === p.email);

  // ---- cancelling -------------------------------------------------------------

  it("Confirm cancelling an event keeps it marked cancelled with who, when and the message, and queues one email through the outbox that reaches everyone signed up and nobody else", async () => {
    const w = await lifeWorld();
    const [a, b, left, outsider] = [
      await w.person(),
      await w.person(),
      await w.person(),
      await w.person(),
    ];
    const made = await w.create({ title: "Beach cleanup" });
    const id = made.data.id as string;
    await w.signUp(id, [a.id, b.id, left.id]);
    await w.dropSignUp(id, left.id);
    expect((await w.get(id)).cancelled).toBeNull();

    const r = await w.cancel(w.creator, { id, message: "  Rain is coming.  " });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data).toMatchObject({ id, title: "Beach cleanup", cancelled: 1 });

    // It stays, with everything it had.
    const e = await w.get(id);
    expect(e.title).toBe("Beach cleanup");
    expect(e.cancelled).toEqual({
      at: PINNED,
      byId: w.creator.id,
      message: "Rain is coming.",
    });
    expect([...e.signedUpIds].sort()).toEqual([a.id, b.id].sort());
    expect(e.signUps).toHaveLength(3);
    expect(e.attendCredit).toHaveLength(1);
    expect(await w.audits("events.cancel")).toHaveLength(1);
    expect(await w.notifications()).toHaveLength(0);

    // One outbox row, and nothing is sent until it is delivered.
    const rows = await w.outboxRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.doneAt).toBeNull();
    expect(w.delivered).toHaveLength(0);

    expect(await w.deliver()).toMatchObject({ failed: 0 });
    expect(w.delivered.map((m) => m.to).sort()).toEqual(
      [a.email, b.email].sort(),
    );
    expect(mailTo(w.delivered, left)).toHaveLength(0);
    expect(mailTo(w.delivered, outsider)).toHaveLength(0);
    for (const mail of w.delivered) {
      expect(mail.subject).toBe("Cancelled: Beach cleanup, Tue, Mar 2");
      expect(mail.text).toContain("Beach cleanup");
      expect(mail.text).toContain("Tue, Mar 2");
      expect(mail.text).toContain("Rain is coming.");
    }
    expect((await w.outboxRows())[0]!.doneAt).not.toBeNull();
  });

  it("Confirm a cancel with no message, or only spaces, keeps no message", async () => {
    const w = await lifeWorld();
    const first = (await w.create()).data.id as string;
    const second = (await w.create()).data.id as string;
    expect(
      (await w.cancel(w.creator, { id: first, message: undefined })).ok,
    ).toBe(true);
    expect((await w.cancel(w.creator, { id: second, message: "   " })).ok).toBe(
      true,
    );
    expect((await w.get(first)).cancelled.message).toBeNull();
    expect((await w.get(second)).cancelled.message).toBeNull();
  });

  it("Confirm, with the chapter allowing it, the organiser, an event's chair and anyone with Edit all calendars may cancel it, and everyone else is refused with nothing changed or queued", async () => {
    const w = await lifeWorld();
    await w.allowChairs();
    const chair = await w.person();
    const stranger = await w.person();
    const otherCreator = await w.grantedOnly("edit-all-calendars");
    const mine = (await w.create({ chairIds: [chair.id] })).data.id as string;
    const viaChair = (await w.create({ chairIds: [chair.id] })).data
      .id as string;
    const viaCreator = (await w.create()).data.id as string;
    const refused = (await w.create({ chairIds: [chair.id] })).data
      .id as string;

    for (const [who, id] of [
      [w.creator, mine],
      [chair, viaChair],
      [otherCreator, viaCreator],
    ] as const) {
      const r = await w.cancel(who, { id });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect((await w.get(id)).cancelled).toMatchObject({ byId: who.id });
    }

    const before = (await w.outboxRows()).length;
    const audited = (await w.audits("events.cancel")).length;
    expect(await w.cancel(stranger, { id: refused })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect((await w.cancel(null, { id: refused })).error).toBe("not-signed-in");
    expect((await w.get(refused)).cancelled).toBeNull();
    expect((await w.outboxRows()).length).toBe(before);
    expect((await w.audits("events.cancel")).length).toBe(audited);
    expect((await w.cancel(w.creator, { id: randomUUID() })).error).toBe(
      "not-found",
    );
  });

  it("Confirm cancelling an event that is already cancelled changes nothing: not who, when or the message, and nobody is emailed again", async () => {
    const w = await lifeWorld();
    const a = await w.person();
    const otherCreator = await w.grantedOnly("edit-all-calendars");
    const id = (await w.create()).data.id as string;
    await w.signUp(id, [a.id]);

    expect((await w.cancel(w.creator, { id, message: "First" })).ok).toBe(true);
    await w.deliver();
    expect(w.delivered).toHaveLength(1);

    (await load("@root/server/clock.ts")).pinClock(
      new Date(PINNED.getTime() + 3_600_000),
    );
    const again = await w.cancel(otherCreator, { id, message: "Second" });
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect(again.data.cancelled).toBe(0);
    expect((await w.get(id)).cancelled).toEqual({
      at: PINNED,
      byId: w.creator.id,
      message: "First",
    });
    expect(await w.outboxRows()).toHaveLength(1);
    expect(await w.audits("events.cancel")).toHaveLength(1);
    await w.deliver();
    expect(w.delivered).toHaveLength(1);
  });

  it("Confirm a cancelled event takes no sign-ups, no volunteering and no note changes, and what was there stays", async () => {
    const w = await lifeWorld();
    const x = await w.person();
    const y = await w.person();
    const z = await w.person();
    const id = (await w.create({ volunteerChairs: 2 })).data.id as string;
    expect(
      (
        await w.actions.signUpForEvent(
          w.db,
          { memberId: x.id },
          { id, note: "Hi" },
        )
      ).ok,
    ).toBe(true);
    expect((await w.cancel(w.creator, { id })).ok).toBe(true);

    const refused = [
      await w.actions.signUpForEvent(w.db, { memberId: y.id }, { id }),
      await w.actions.cancelEventSignUp(w.db, { memberId: x.id }, { id }),
      await w.actions.saveSignUpNote(
        w.db,
        { memberId: x.id },
        { id, note: "Changed", noteForEveryone: false },
      ),
      await w.actions.volunteerToChair(w.db, { memberId: z.id }, { id }),
    ];
    for (const r of refused)
      expect(r.error, JSON.stringify(r)).toBe("invalid-input");

    const e = await w.get(id);
    expect(e.signedUpIds).toEqual([x.id]);
    expect(e.signUps).toEqual([
      { memberId: x.id, note: "Hi", noteForEveryone: false, cancelled: false },
    ]);
    expect(e.chairIds).not.toContain(z.id);
  });

  it("Confirm cancelling an event with 60 people signed up queues one outbox job, and when Gmail fails part way a retry emails everyone once and skips those already done", async () => {
    const w = await lifeWorld();
    const people = await w.crowd(60);
    const id = (await w.create()).data.id as string;
    await w.signUp(
      id,
      people.map((p) => p.id),
    );
    expect((await w.cancel(w.creator, { id })).ok).toBe(true);
    expect(await w.outboxRows()).toHaveLength(1);

    // Gmail takes 25 messages, refuses one, then recovers.
    w.google.respond(
      SEND,
      ...Array.from({ length: 25 }, () => w.ok),
      { status: 400, json: { error: { message: "refused" } } },
      w.ok,
    );
    expect((await w.deliver()).failed).toBeGreaterThan(0);
    expect(w.delivered.length).toBeGreaterThanOrEqual(25);
    expect(w.delivered.length).toBeLessThan(60);
    expect(new Set(w.delivered.map((m) => m.to)).size).toBe(w.delivered.length);
    const [pending] = await w.outboxRows();
    expect(pending!.doneAt).toBeNull();
    for (const p of people.filter((p) => mailTo(w.delivered, p).length)) {
      expect(pending!.doneSteps).toContain(`email:${p.id}`);
    }

    expect(await w.deliver()).toMatchObject({ failed: 0 });
    expect(w.delivered).toHaveLength(60);
    expect(w.delivered.map((m) => m.to).sort()).toEqual(
      people.map((p) => p.email).sort(),
    );
    const rows = await w.outboxRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.doneAt).not.toBeNull();
    for (const p of people) {
      expect(rows[0]!.doneSteps).toContain(`email:${p.id}`);
    }

    await w.deliver();
    expect(w.delivered).toHaveLength(60);
  }, 120_000);

  it("Confirm a cancelled event never counts toward progress, and an event that isn't cancelled does", async () => {
    const w = await lifeWorld();
    const live = (await w.create({ title: "Live" })).data.id as string;
    const gone = (await w.create({ title: "Gone" })).data.id as string;
    expect((await w.cancel(w.creator, { id: gone })).ok).toBe(true);

    const { countsTowardProgress } = await load("@root/server/events.ts");
    const counted = (await w.db
      .select({ id: w.s.events.id })
      .from(w.s.events)
      .where(countsTowardProgress)) as { id: string }[];
    expect(counted.map((r) => r.id)).toEqual([live]);
  });

  it("Confirm cancelling every date of a series cancels each, queues one outbox job, and emails each person once, naming only the dates they signed up for", async () => {
    const w = await lifeWorld();
    const [a, b, c] = [await w.person(), await w.person(), await w.person()];
    const ids = await w.series();
    await w.signUp(ids[0]!, [a.id, b.id]);
    await w.signUp(ids[1]!, [b.id, c.id]);
    await w.signUp(ids[2]!, [a.id, b.id]);

    const r = await w.cancel(w.creator, { id: ids[1], applyTo: "all" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.cancelled).toBe(3);
    expect(await w.cancelledIn(ids)).toEqual([...ids].sort());
    expect(await w.outboxRows()).toHaveLength(1);

    expect(await w.deliver()).toMatchObject({ failed: 0 });
    expect(w.delivered).toHaveLength(3);
    const [forA] = mailTo(w.delivered, a);
    const [forB] = mailTo(w.delivered, b);
    const [forC] = mailTo(w.delivered, c);
    expect(forA!.text).toContain("Tue, Mar 2");
    expect(forA!.text).toContain("Tue, Mar 16");
    expect(forA!.text).not.toContain("Tue, Mar 9");
    for (const d of ["Tue, Mar 2", "Tue, Mar 9", "Tue, Mar 16"]) {
      expect(forB!.text).toContain(d);
    }
    expect(forC!.text).toContain("Tue, Mar 9");
    expect(forC!.text).not.toContain("Tue, Mar 2");
    expect(forC!.text).not.toContain("Tue, Mar 16");
  });

  it("Confirm cancelling This and following events cancels that date and the later ones only, and This event, which is the default, only that date", async () => {
    const w = await lifeWorld();
    const [a, b, c] = [await w.person(), await w.person(), await w.person()];
    const ids = await w.series();
    await w.signUp(ids[0]!, [a.id, b.id]);
    await w.signUp(ids[1]!, [b.id, c.id]);
    await w.signUp(ids[2]!, [a.id, b.id]);
    const cancelledIds = () => w.cancelledIn(ids);

    const following = await w.cancel(w.creator, {
      id: ids[1],
      applyTo: "following",
    });
    expect(following.ok, JSON.stringify(following)).toBe(true);
    expect(following.data.cancelled).toBe(2);
    expect(await cancelledIds()).toEqual([ids[1]!, ids[2]!].sort());
    await w.deliver();
    expect(w.delivered).toHaveLength(3);
    expect(mailTo(w.delivered, a)[0]!.text).toContain("Tue, Mar 16");
    expect(mailTo(w.delivered, a)[0]!.text).not.toContain("Tue, Mar 2");
    expect(mailTo(w.delivered, b)[0]!.text).toContain("Tue, Mar 9");
    expect(mailTo(w.delivered, b)[0]!.text).toContain("Tue, Mar 16");
    expect(mailTo(w.delivered, b)[0]!.text).not.toContain("Tue, Mar 2");

    // A second series, and one date of it, with no applyTo given.
    const other = await w.series();
    await w.signUp(other[1]!, [b.id, c.id]);
    const before = w.delivered.length;
    const one = await w.cancel(w.creator, { id: other[1] });
    expect(one.data.cancelled).toBe(1);
    expect(await w.cancelledIn(other)).toEqual([other[1]]);
    await w.deliver();
    expect(
      w.delivered
        .slice(before)
        .map((m) => m.to)
        .sort(),
    ).toEqual([b.email, c.email].sort());
  });

  it("Confirm cancelling a whole series after one date was cancelled cancels only the rest, as its own outbox job, and emails name only those dates", async () => {
    const w = await lifeWorld();
    const [a, b, c] = [await w.person(), await w.person(), await w.person()];
    const ids = await w.series();
    await w.signUp(ids[0]!, [a.id, b.id]);
    await w.signUp(ids[1]!, [b.id, c.id]);
    await w.signUp(ids[2]!, [a.id, b.id]);

    expect((await w.cancel(w.creator, { id: ids[1] })).data.cancelled).toBe(1);
    await w.deliver();
    const before = w.delivered.length;
    const rest = await w.cancel(w.creator, { id: ids[0], applyTo: "all" });
    expect(rest.data.cancelled).toBe(2);
    expect(await w.outboxRows()).toHaveLength(2);
    await w.deliver();

    const later = w.delivered.slice(before);
    expect(later.map((m) => m.to).sort()).toEqual([a.email, b.email].sort());
    for (const mail of later) {
      expect(mail.text).toContain("Tue, Mar 2");
      expect(mail.text).toContain("Tue, Mar 16");
      expect(mail.text).not.toContain("Tue, Mar 9");
    }
    expect(await w.audits("events.cancel")).toHaveLength(2);
  });

  it("Confirm cancelling a series needs permission on every date in scope: a chair of one date can cancel that date only, and nothing changes when it is refused", async () => {
    const w = await lifeWorld();
    await w.allowChairs();
    const chair = await w.person();
    const a = await w.person();
    const ids = await w.series();
    await w.db
      .insert(w.s.eventChairs)
      .values({ eventId: ids[1], memberId: chair.id });
    await w.signUp(ids[1]!, [a.id]);

    for (const applyTo of ["all", "following"]) {
      expect(await w.cancel(chair, { id: ids[1], applyTo })).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.cancelledIn(ids)).toEqual([]);
    expect(await w.outboxRows()).toHaveLength(0);
    expect(await w.audits("events.cancel")).toHaveLength(0);

    const own = await w.cancel(chair, { id: ids[1], applyTo: "this" });
    expect(own.ok, JSON.stringify(own)).toBe(true);
    expect(await w.cancelledIn(ids)).toEqual([ids[1]]);
  });

  // ---- deleting ---------------------------------------------------------------

  it("Confirm before deleting, HQ says how many members are signed up (cancelled sign-ups not counted) and how many files the event has, and the question changes nothing", async () => {
    const w = await lifeWorld();
    const [a, b, c] = [await w.person(), await w.person(), await w.person()];
    const stranger = await w.person();
    const id = (await w.create()).data.id as string;
    const other = (await w.create({ title: "Other" })).data.id as string;
    await w.signUp(id, [a.id, b.id, c.id]);
    await w.dropSignUp(id, c.id);
    await w.signUp(other, [a.id]);
    await w.addFile(id, { kind: "description-image" });
    await w.addFile(id, { kind: "event-file" });
    await w.addFile(id, {
      deletedAt: PINNED,
      deleteReason: "Removed by an organiser",
    });
    await w.addFile(other);
    const before = (await w.allOutboxRows()).length;

    const r = await w.describe_(w.creator, { id });
    expect(r).toEqual({
      ok: true,
      data: {
        events: 1,
        members: 2,
        files: 2,
        googleCalendars: [],
        refusal:
          "This event has participants, so it can't be deleted. Cancel it first.",
      },
    });
    expect(await w.describe_(stranger, { id })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect((await w.describe_(null, { id })).error).toBe("not-signed-in");
    expect((await w.describe_(w.creator, { id: randomUUID() })).error).toBe(
      "not-found",
    );

    // Asking deleted nothing and told nobody.
    expect((await w.get(id)).title).toBe("Beach cleanup");
    expect(await w.signUpRows(id)).toHaveLength(3);
    expect(await w.notifications()).toHaveLength(0);
    expect(await w.allOutboxRows()).toHaveLength(before);
    expect(await w.audits("events.delete")).toHaveLength(0);
  });

  it("Confirm before deleting a closed event that gave credit, HQ says how many members lose the credit and what each loses, and says nothing of credit for an event not closed or one closed giving none", async () => {
    const w = await lifeWorld();
    const [a, b, c] = [await w.person(), await w.person(), await w.person()];
    const { eq } = await load("drizzle-orm");
    const credited = async (id: string, people: { id: string }[]) => {
      const [{ id: termId }] = await w.db.select().from(w.s.terms);
      await w.db
        .insert(w.s.requirementTerms)
        .values([
          { requirementId: w.service, termId },
          { requirementId: w.meetings, termId },
        ])
        .onConflictDoNothing();
      await w.db.insert(w.s.credits).values(
        people.flatMap((p) => [
          {
            requirementId: w.service,
            termId,
            memberId: p.id,
            amount: 180,
            source: "event",
            eventId: id,
          },
          {
            requirementId: w.meetings,
            termId,
            memberId: p.id,
            amount: 1,
            source: "event",
            eventId: id,
          },
        ]),
      );
    };
    const close = (id: string) =>
      w.db
        .update(w.s.events)
        .set({ closedAt: w.at("2027-03-03T13:00") })
        .where(eq(w.s.events.id, id));
    const credit = async (id: string) => {
      const { events, members, files, googleCalendars, refusal, ...rest } = (
        await w.describe_(w.creator, { id })
      ).data;
      expect({ events, members, files, googleCalendars }).toEqual({
        events: 1,
        members: 0,
        files: 0,
        googleCalendars: [],
      });
      void refusal;
      return rest;
    };
    const attend = [
      { requirementId: w.service, credit: "3h" },
      { requirementId: w.meetings, credit: "1" },
    ];

    const many = (await w.create({ attendCredit: attend })).data.id as string;
    await credited(many, [a, b, c]);
    await close(many);
    const lost = JSON.stringify(await credit(many));
    expect(lost).toContain("3");
    expect(lost).toContain("Service 3h, Meetings 1");

    const one = (await w.create({ attendCredit: attend })).data.id as string;
    await credited(one, [a]);
    await close(one);
    const single = JSON.stringify(await credit(one));
    expect(single).toContain("1");
    expect(single).toContain("Service 3h, Meetings 1");

    const open = (await w.create({ attendCredit: attend })).data.id as string;
    expect(await credit(open)).toEqual({});

    const none = (await w.create({ attendCredit: attend })).data.id as string;
    await close(none);
    expect(await credit(none)).toEqual({});
  });

  it("Confirm describing a series says how many dates, members and files each scope reaches", async () => {
    const w = await lifeWorld();
    const [a, b, c] = [await w.person(), await w.person(), await w.person()];
    const ids = await w.series();
    await w.signUp(ids[0]!, [a.id, b.id]);
    await w.signUp(ids[1]!, [b.id, c.id]);
    await w.signUp(ids[2]!, [a.id, b.id]);
    await w.addFile(ids[2]!);

    const read = async (applyTo?: string) => {
      const {
        refusal: _refusal,
        credit: _credit,
        ...counts
      } = (await w.describe_(w.creator, { id: ids[1], applyTo })).data;
      return counts;
    };
    expect(await read()).toEqual({
      events: 1,
      members: 2,
      files: 0,
      googleCalendars: [],
    });
    expect(await read("this")).toEqual({
      events: 1,
      members: 2,
      files: 0,
      googleCalendars: [],
    });
    expect(await read("following")).toEqual({
      events: 2,
      members: 3,
      files: 1,
      googleCalendars: [],
    });
    expect(await read("all")).toEqual({
      events: 3,
      members: 3,
      files: 1,
      googleCalendars: [],
    });
  });

  /** A Google calendar HQ knows by name, and the events whose copies sit on it. */
  async function copiesOn(
    w: Awaited<ReturnType<typeof lifeWorld>>,
    name: string,
    eventIds: string[],
  ) {
    // Calendar names are unique ignoring case, so a second copy on the same
    // calendar reuses it.
    const [known] = await w.db
      .select()
      .from(w.s.calendars)
      .where(eq(w.s.calendars.name, name));
    const googleCalendarId = known?.googleCalendarId ?? `gcal-${randomUUID()}`;
    if (!known)
      await w.db
        .insert(w.s.calendars)
        .values({ name, color: "blue", googleCalendarId });
    if (eventIds.length)
      await w.db
        .insert(w.s.googleEventCopies)
        .values(eventIds.map((eventId) => ({ eventId, googleCalendarId })));
  }
  const calendarNames = (r: { data?: { googleCalendars: string[] } }) =>
    [...(r.data?.googleCalendars ?? [])].sort();

  it("Confirm before deleting, HQ names the Google calendar that holds the event's copy, and says none when it has no copy", async () => {
    const w = await lifeWorld();
    const id = (await w.create()).data.id as string;
    const other = (await w.create({ title: "Other" })).data.id as string;

    // No copy yet: nothing to take off Google.
    expect((await w.describe_(w.creator, { id })).data.googleCalendars).toEqual(
      [],
    );

    await copiesOn(w, "Tabling", [id]);
    // Another event's copy, on another calendar, isn't this event's.
    await copiesOn(w, "Mixers", [other]);
    const r = await w.describe_(w.creator, { id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.googleCalendars).toEqual(["Tabling"]);
    expect((await w.describe_(w.creator, { id: other })).data).toMatchObject({
      googleCalendars: ["Mixers"],
    });
  });

  it("Confirm describing a series names the Google calendars only of the dates in scope, each name once, and none when no date in scope has a copy", async () => {
    const w = await lifeWorld();
    const ids = await w.series();
    // The first date's copy is on Tabling, the last on Mixers, the middle has none.
    await copiesOn(w, "Tabling", [ids[0]!]);
    await copiesOn(w, "Mixers", [ids[2]!]);

    const read = async (applyTo?: string) =>
      calendarNames(await w.describe_(w.creator, { id: ids[1], applyTo }));
    expect(await read()).toEqual([]);
    expect(await read("this")).toEqual([]);
    expect(await read("following")).toEqual(["Mixers"]);
    expect(await read("all")).toEqual(["Mixers", "Tabling"]);

    // A second copy on a calendar already named doesn't name it twice.
    await copiesOn(w, "Tabling", [ids[1]!]);
    expect(await read("this")).toEqual(["Tabling"]);
    expect(await read("following")).toEqual(["Mixers", "Tabling"]);
    expect(await read("all")).toEqual(["Mixers", "Tabling"]);
    // Asking changed nothing.
    expect((await w.eventRows(ids)).length).toBe(3);
  });

  it("Confirm deleting an event removes it with its sign-ups, credit and chairs, marks its files deleted, and leaves other events alone", async () => {
    const w = await lifeWorld();
    const [a, b, c] = [await w.person(), await w.person(), await w.person()];
    const chair = await w.person();
    const id = (await w.create({ chairIds: [chair.id] })).data.id as string;
    const other = (await w.create({ title: "Other" })).data.id as string;
    await w.signUp(id, [a.id, b.id, c.id]);
    await w.signUp(other, [a.id]);
    const f1 = await w.addFile(id, { kind: "description-image" });
    const f2 = await w.addFile(id);
    const f3 = await w.addFile(other);
    // People are on it, so it is cancelled before it can be deleted.
    expect((await w.cancel(w.creator, { id })).ok).toBe(true);
    const queuedFor = (await w.syncRows(id)).length;
    const queuedForOther = (await w.syncRows(other)).length;

    const r = await w.remove(w.creator, { id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data).toMatchObject({ id, title: "Beach cleanup", deleted: 1 });
    // Its Google copy goes with it: one more row for this event, none for the other.
    expect((await w.syncRows(id)).length).toBe(queuedFor + 1);
    expect((await w.syncRows(other)).length).toBe(queuedForOther);

    expect(await w.get(id)).toBeNull();
    expect(await w.eventRows([id])).toHaveLength(0);
    expect(await w.signUpRows(id)).toHaveLength(0);
    expect(
      await w.db
        .select()
        .from(w.s.eventCredits)
        .where(eq(w.s.eventCredits.eventId, id)),
    ).toHaveLength(0);
    expect(
      await w.db
        .select()
        .from(w.s.eventChairs)
        .where(eq(w.s.eventChairs.eventId, id)),
    ).toHaveLength(0);

    for (const f of [f1, f2]) {
      const row = await w.fileRow(f.id);
      expect(row.deletedAt).not.toBeNull();
      expect(row.deletedBy).toBe(w.creator.id);
      expect(row.deleteReason).toBeTruthy();
    }
    expect((await w.fileRow(f3.id)).deletedAt).toBeNull();

    expect((await w.get(other)).title).toBe("Other");
    expect(await w.signUpRows(other)).toHaveLength(1);
    expect(await w.audits("events.delete")).toEqual([
      expect.objectContaining({
        recordId: id,
        recordName: "Beach cleanup",
        actorMemberId: w.creator.id,
      }),
    ]);
    expect((await w.remove(w.creator, { id })).error).toBe("not-found");
  });

  it("Confirm deleting a cancelled event with people signed up tells nobody a second time: no deleted notification and no deleted email is made", async () => {
    const w = await lifeWorld();
    await w.calendarsOff();
    const [a, b] = [await w.person(), await w.person()];
    const id = (await w.create()).data.id as string;
    await w.signUp(id, [a.id, b.id]);
    expect((await w.cancel(w.creator, { id })).ok).toBe(true);
    const before = (await w.notifications()).length;

    expect((await w.remove(w.creator, { id })).ok).toBe(true);
    expect(await w.syncRows(id)).toHaveLength(0);
    const notes = await w.notifications();
    expect(notes.filter((n) => n.kind === "event-deleted")).toHaveLength(0);
    expect(notes).toHaveLength(before);
    expect(
      (await w.allOutboxRows()).filter((r) => r.kind === "notification-email"),
    ).toHaveLength(0);
  });

  it("Confirm deleting an event with participants that isn't cancelled is refused for each kind of person: a sign-up, a waiting list entry, a guest, a check-in and credit given, and nothing is deleted or sent", async () => {
    const w = await lifeWorld();
    const kinds = {
      signUp: (id: string, m: { id: string }) =>
        w.db.insert(w.s.eventSignUps).values({ eventId: id, memberId: m.id }),
      waitlist: (id: string, m: { id: string }) =>
        w.db.insert(w.s.eventWaitlist).values({ eventId: id, memberId: m.id }),
      guest: (id: string) =>
        w.db
          .insert(w.s.eventGuests)
          .values({ eventId: id, name: "Sam Rivera", email: null }),
      checkIn: (id: string, m: { id: string }) =>
        w.db
          .insert(w.s.eventCheckIns)
          .values({ eventId: id, memberId: m.id, method: "hand" }),
    };
    for (const add of Object.values(kinds)) {
      const id = (await w.create()).data.id as string;
      await add(id, await w.person());
      const refused = await w.remove(w.creator, { id });
      expect(refused.ok, JSON.stringify(refused)).toBe(false);
      expect(await w.eventRows([id])).toHaveLength(1);
    }
    expect(
      (await w.notifications()).filter((n) => n.kind === "event-deleted"),
    ).toHaveLength(0);
  });

  it("Confirm cancelling an event with someone on it is refused without a reason, or with only spaces, and nothing is cancelled", async () => {
    const w = await lifeWorld();
    const a = await w.person();
    const id = (await w.create()).data.id as string;
    await w.signUp(id, [a.id]);
    for (const message of [undefined, "", "   "]) {
      const refused = await w.cancel(w.creator, { id, message });
      expect(refused.ok, JSON.stringify(refused)).toBe(false);
    }
    expect((await w.get(id)).cancelled).toBeNull();
    expect((await w.outboxRows()).length).toBe(0);
    expect((await w.cancel(w.creator, { id, message: "Rain" })).ok).toBe(true);
  });

  it("Confirm cancelling a started event with participants, with the chapter allowing it, still needs a reason, and nothing is cancelled without one", async () => {
    const w = await lifeWorld();
    const a = await w.person();
    const id = (await w.create()).data.id as string;
    await w.signUp(id, [a.id]);
    await w.db
      .insert(w.s.chapterSettings)
      .values({ name: "cancelAfterStart", value: "true" });
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-03-03T12:00:00Z"),
    );
    for (const message of [undefined, "", "   "]) {
      const refused = await w.cancel(w.creator, { id, message });
      expect(refused.ok, JSON.stringify(refused)).toBe(false);
    }
    expect((await w.get(id)).cancelled).toBeNull();
    expect((await w.cancel(w.creator, { id, message: "Rain" })).ok).toBe(true);
    expect((await w.get(id)).cancelled).not.toBeNull();
  });

  it("Confirm, with the chapter allowing it, the organiser, an event's chair and anyone with Edit all calendars may delete it, and everyone else is refused with nothing changed", async () => {
    const w = await lifeWorld();
    await w.allowChairs();
    const chair = await w.person();
    const stranger = await w.person();
    const a = await w.person();
    const otherCreator = await w.grantedOnly("edit-all-calendars");
    const mine = (await w.create()).data.id as string;
    const viaChair = (await w.create({ chairIds: [chair.id] })).data
      .id as string;
    const viaCreator = (await w.create()).data.id as string;
    const refused = (await w.create({ chairIds: [chair.id] })).data
      .id as string;
    await w.signUp(refused, [a.id]);
    const file = await w.addFile(refused);

    expect(await w.remove(stranger, { id: refused })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect((await w.remove(null, { id: refused })).error).toBe("not-signed-in");
    expect((await w.get(refused)).title).toBe("Beach cleanup");
    expect(await w.signUpRows(refused)).toHaveLength(1);
    expect((await w.fileRow(file.id)).deletedAt).toBeNull();
    expect(await w.notifications()).toHaveLength(0);
    expect(await w.audits("events.delete")).toHaveLength(0);

    for (const [who, id] of [
      [w.creator, mine],
      [chair, viaChair],
      [otherCreator, viaCreator],
    ] as const) {
      const r = await w.remove(who, { id });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(await w.get(id)).toBeNull();
    }
  });

  it("Confirm a cancelled event can still be deleted", async () => {
    const w = await lifeWorld();
    const id = (await w.create()).data.id as string;
    expect((await w.cancel(w.creator, { id })).ok).toBe(true);
    expect((await w.remove(w.creator, { id })).ok).toBe(true);
    expect(await w.get(id)).toBeNull();
  });

  it("Confirm deleting This event or This and following events removes only those dates of a series, nobody is told again, and permission is needed on every date", async () => {
    const w = await lifeWorld();
    const [a, b, c] = [await w.person(), await w.person(), await w.person()];
    const chair = await w.person();
    const ids = await w.series();
    await w.signUp(ids[0]!, [a.id, b.id]);
    await w.signUp(ids[1]!, [b.id, c.id]);
    await w.signUp(ids[2]!, [a.id, b.id]);
    await w.db
      .insert(w.s.eventChairs)
      .values({ eventId: ids[1], memberId: chair.id });
    const queued = async () =>
      Promise.all(ids.map(async (d) => (await w.syncRows(d!)).length));
    // The dates have participants, so they are cancelled before deleting.
    expect((await w.cancel(w.creator, { id: ids[0], applyTo: "all" })).ok).toBe(
      true,
    );
    const queuedBefore = await queued();

    // A chair of one date can't take a wider scope; nothing is lost or sent.
    for (const applyTo of ["all", "following"]) {
      expect(await w.remove(chair, { id: ids[1], applyTo })).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.eventRows(ids)).toHaveLength(3);
    expect(await queued()).toEqual(queuedBefore);

    const one = await w.remove(w.creator, { id: ids[0] });
    expect(one.ok, JSON.stringify(one)).toBe(true);
    expect(one.data.deleted).toBe(1);
    expect((await w.eventRows(ids)).map((e) => e.id).sort()).toEqual(
      [ids[1]!, ids[2]!].sort(),
    );

    const rest = await w.remove(w.creator, {
      id: ids[1],
      applyTo: "following",
    });
    expect(rest.data.deleted).toBe(2);
    expect(await w.eventRows(ids)).toHaveLength(0);
    // One more Google row for each date deleted, whatever the scope.
    expect(await queued()).toEqual(queuedBefore.map((n) => n + 1));
    // Cancelled first, so nobody is told about the deletion.
    expect(
      (await w.notifications()).filter((n) => n.kind === "event-deleted"),
    ).toHaveLength(0);

    // With the chapter setting on, the chair can delete the one date they chair.
    await w.allowChairs();
    const again = await w.series();
    await w.db
      .insert(w.s.eventChairs)
      .values({ eventId: again[1], memberId: chair.id });
    expect((await w.remove(chair, { id: again[1] })).ok).toBe(true);
    expect(await w.eventRows(again)).toHaveLength(2);
  });

  it("Confirm cancelling, describing a delete and deleting all answer not found while the events switch is off, even for an admin, and nothing changes", async () => {
    const w = await lifeWorld();
    const a = await w.person();
    const id = (await w.create()).data.id as string;
    await w.signUp(id, [a.id]);
    await w.switchOff();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });

    for (const r of [
      await w.cancel(admin, { id }),
      await w.describe_(admin, { id }),
      await w.remove(admin, { id }),
    ]) {
      expect(r.error).toBe("not-found");
    }
    expect(await w.eventRows([id])).toHaveLength(1);
    expect((await w.get(id)).cancelled).toBeNull();
    expect(await w.signUpRows(id)).toHaveLength(1);
    expect(await w.outboxRows()).toHaveLength(0);
    expect(await w.notifications()).toHaveLength(0);
  });
});

// ---- saving from a form that's out of date -----------------------------------
//
// updateEvent also takes `loaded`: what the form showed when it opened, the same
// fields it sends (no id, files or applyTo) and `at`, the epoch ms it opened.
// Only what the person changed from that is saved. `loaded: null` is a tab
// opened before the form sent it. Left out, a save replaces everything.

const RELOAD =
  "This has changed since you opened it. Reload the page to see it.";
const HOUR = 3_600_000;

/** An officer named Priya Raman, a second and a third, all able to edit. */
async function editors() {
  const w = await world();
  const clock = await load("@root/server/clock.ts");
  // A few days after anything world() made, a minute later at every step.
  let time = PINNED.getTime() + 72 * HOUR;
  const later = (ms = 60_000) => {
    time += ms;
    clock.pinClock(new Date(time));
    return time;
  };
  later();
  const officer = async (firstName: string, lastName: string) => {
    const m = await w.grantedOnly("edit-all-calendars");
    await w.db
      .update(w.s.members)
      .set({ firstName, lastName })
      .where(eq(w.s.members.id, m.id));
    return { memberId: m.id as string };
  };
  const priya = await officer("Priya", "Raman");
  const ben = await officer("Ben", "Okafor");
  const cam = await officer("Cam", "Diaz");

  /** Everything the Edit event form sends, as a new event is saved. */
  const fields = (over: Record<string, unknown> = {}) => ({
    ...w.base(),
    allDay: false,
    locations: [{ text: "Room 1" }],
    description: "",
    driverCredit: [],
    organiserId: w.creator.id,
    chairIds: [] as string[],
    chairCredits: [],
    volunteerChairs: null,
    attendanceLimit: null,
    signUpsOpen: null,
    signUpsLock: null,
    calendarId: null,
    whoCanSee: "everyone",
    whoCanSignUp: "everyone-who-can-see",
    ...over,
  });
  const make = async (over: Record<string, unknown> = {}) => {
    const r = await w.actions.createEvent(w.db, w.actor, fields(over));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  /** A form on the event, showing `shows`, opened now. */
  const openForm = (
    who: { memberId: string },
    id: string,
    shows = fields(),
  ) => {
    const loaded = { at: later(), ...shows };
    return (
      changes: Record<string, unknown>,
      extra: Record<string, unknown> = {},
    ) => {
      later();
      return w.actions.updateEvent(w.db, who, {
        ...shows,
        ...changes,
        id,
        loaded,
        ...extra,
      });
    };
  };
  const saved = async (r: Promise<unknown>) => {
    const done = (await r) as { ok: boolean };
    expect(done.ok, JSON.stringify(done)).toBe(true);
  };
  const read = async (id: string) => {
    const e = await w.get(id);
    return {
      title: e.title as string,
      starts: e.starts as Date,
      ends: e.ends as Date,
      locations: e.locations.map((l: { text: string }) => l.text) as string[],
      description: e.descriptionHtml as string,
      credit: e.attendCredit.map((c: { amount: number }) => c.amount),
      chairIds: e.chairIds as string[],
      attendanceLimit: e.attendanceLimit as number | null,
      whoCanSee: e.whoCanSee,
      whoCanSignUp: e.whoCanSignUp,
    };
  };
  const audits = async () =>
    ((await w.db.select().from(w.s.auditLog)) as unknown[]).length;
  const accountType = async (name: string, sortOrder: number) =>
    (
      await w.db
        .insert(w.s.accountTypes)
        .values({ name, pluralName: `${name}s`, sortOrder })
        .returning()
    )[0]!.id as string;
  const types = (...ids: string[]) => ({
    accountTypeIds: ids,
    groupIds: [],
    positionIds: [],
  });
  return {
    ...w,
    priya,
    ben,
    cam,
    later,
    fields,
    make,
    openForm,
    saved,
    read,
    audits,
    accountType,
    types,
  };
}

describe("Saving an event from a form that's out of date", () => {
  it("Confirm what one person changed and what another changed from an older form both stay", async () => {
    const w = await editors();
    const chair = await w.member();
    const credit = [{ requirementId: w.service, credit: "3h" }];
    const pairs: [Record<string, unknown>, Record<string, unknown>, object][] =
      [
        [
          { locations: [{ text: "Dock 3" }] },
          { title: "Harbor cleanup" },
          { locations: ["Dock 3"], title: "Harbor cleanup" },
        ],
        [
          { attendCredit: credit },
          { chairIds: [chair.id] },
          { credit: [180], chairIds: [chair.id] },
        ],
        [
          { chairIds: [chair.id] },
          { attendCredit: credit },
          { credit: [180], chairIds: [chair.id] },
        ],
        [
          { description: "<p>Bring water</p>" },
          { attendanceLimit: 12 },
          { description: "<p>Bring water</p>", attendanceLimit: 12 },
        ],
      ];
    for (const [first, second, both] of pairs) {
      const id = await w.make();
      const stale = w.openForm(w.ben, id);
      await w.saved(w.openForm(w.priya, id)(first));
      await w.saved(stale(second));
      expect(await w.read(id), JSON.stringify(second)).toMatchObject(both);
    }
  });

  it("Confirm changing only the limit for all dates gives every date the limit and changes nothing else on any of them", async () => {
    const w = await editors();
    const first = await w.make({
      repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 4 } },
    });
    const ids = (
      (await w.db.select().from(w.s.events)) as {
        id: string;
        startsAt: Date;
      }[]
    )
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map((e) => e.id);
    expect(ids).toHaveLength(4);
    expect(ids[0]).toBe(first);
    const date = (day: string, over: Record<string, unknown> = {}) =>
      w.fields({
        starts: `2027-03-${day}T14:00`,
        ends: `2027-03-${day}T16:00`,
        ...over,
      });

    await w.saved(
      w.openForm(
        w.priya,
        ids[2]!,
        date("16"),
      )({
        locations: [{ text: "Annex" }],
      }),
    );
    const stale = w.openForm(w.ben, ids[1]!, date("09"));
    await w.saved(
      w.openForm(w.priya, ids[1]!, date("09"))({ title: "Harbor cleanup" }),
    );
    const all = () => Promise.all(ids.map(w.read));
    const before = await all();

    await w.saved(stale({ attendanceLimit: 12 }, { applyTo: "all" }));
    expect(await all()).toEqual(
      before.map((e) => ({ ...e, attendanceLimit: 12 })),
    );
  });

  /** A refusal over one part: its sentence, who did it, and no other keys. */
  const refusedOver = (
    r: { ok: boolean; error?: string; fieldErrors: Record<string, string[]> },
    part: string,
    said: string,
    by: string,
  ) => {
    expect(r, JSON.stringify(r)).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect(r.fieldErrors, JSON.stringify(r)).toEqual({
      [`changed.${part}`]: [said],
      [`by.${part}`]: [by],
    });
  };

  it("Confirm changing what someone else changed since is refused, saying who changed it to what for each part of the form, and nothing is saved", async () => {
    const w = await editors();
    const named = async (firstName: string, lastName: string) => {
      const m = await w.member();
      await w.db
        .update(w.s.members)
        .set({ firstName, lastName })
        .where(eq(w.s.members.id, m.id));
      return m.id as string;
    };
    const grace = await named("Grace", "Liu");
    const noah = await named("Noah", "Williams");
    const diego = await named("Diego", "Flores");
    const actives = await w.accountType("Active", 1);
    const service = [{ requirementId: w.service, credit: "3h" }];
    // What the form sends beyond a new event's title, times and credit.
    const rest = {
      checkInOpens: "30-before-start",
      checkInCloses: "at-end",
      offersTypedCode: false,
      reminder: "evening-before",
    };
    const cases: {
      had?: Record<string, unknown>;
      theirs: Record<string, unknown>;
      mine: Record<string, unknown>;
      part: string;
      said: string | RegExp;
    }[] = [
      {
        theirs: { title: "Harbor cleanup" },
        mine: { title: "Park cleanup" },
        part: "title",
        said: 'changed it to "Harbor cleanup".',
      },
      {
        theirs: { starts: "2027-03-02T19:00", ends: "2027-03-02T21:30" },
        mine: { ends: "2027-03-02T17:00" },
        part: "times",
        said: "changed it to Tue, Mar 2, 7:00–9:30 PM.",
      },
      {
        theirs: { locations: [{ text: "Dock 3" }] },
        mine: { locations: [{ text: "Annex" }], attendanceLimit: 5 },
        part: "locations",
        said: "changed it to Dock 3.",
      },
      {
        theirs: {
          locations: [{ text: "Mariner's Point" }, { text: "Scripps Park" }],
        },
        mine: { locations: [{ text: "Annex" }] },
        part: "locations",
        said: "changed it to Mariner's Point and Scripps Park.",
      },
      {
        theirs: {
          locations: [
            { text: "Mariner's Point" },
            { text: "Scripps Park" },
            { text: "Dock 3" },
          ],
        },
        mine: { locations: [{ text: "Annex" }] },
        part: "locations",
        said: "changed it to Mariner's Point and 2 more.",
      },
      {
        theirs: { locations: [] },
        mine: { locations: [{ text: "Annex" }] },
        part: "locations",
        said: "took it off.",
      },
      {
        theirs: { description: "<p>Bring water</p>" },
        mine: { description: "<p>Bring gloves</p>" },
        part: "description",
        said: "changed it.",
      },
      {
        had: { description: "<p>Bring water</p>" },
        theirs: { description: "" },
        mine: { description: "<p>Bring gloves</p>" },
        part: "description",
        said: "took it off.",
      },
      {
        theirs: { attendCredit: service },
        mine: {
          attendCredit: [{ requirementId: w.service, credit: "4h" }],
        },
        part: "attendCredit",
        said: "changed it to Service 3h.",
      },
      {
        theirs: { organiserId: diego },
        mine: { organiserId: grace },
        part: "organiser",
        said: "changed it to Diego Flores.",
      },
      {
        theirs: { chairIds: [grace, noah] },
        mine: { chairIds: [diego] },
        part: "chairs",
        said: "changed the chairs or their credit. They're now Grace Liu and Noah Williams.",
      },
      {
        had: { chairIds: [grace] },
        theirs: { chairIds: [] },
        mine: { chairIds: [noah] },
        part: "chairs",
        said: "took them off.",
      },
      {
        theirs: { volunteerChairs: 2 },
        mine: { volunteerChairs: 3 },
        part: "volunteerChairs",
        said: "changed it to 2 members.",
      },
      {
        had: { volunteerChairs: 2 },
        theirs: { volunteerChairs: null },
        mine: { volunteerChairs: 3 },
        part: "volunteerChairs",
        said: "turned it off.",
      },
      {
        theirs: { attendanceLimit: 12 },
        mine: { attendanceLimit: 20 },
        part: "attendanceLimit",
        said: "changed it to 12.",
      },
      {
        had: { attendanceLimit: 12 },
        theirs: { attendanceLimit: null },
        mine: { attendanceLimit: 20 },
        part: "attendanceLimit",
        said: "took it off.",
      },
      {
        theirs: { signUpsOpen: "2027-03-01T09:00" },
        mine: { signUpsOpen: "2027-03-01T10:00" },
        part: "signUps",
        said: "changed when they open and lock. They open Mon, Mar 1 at 9:00 AM and lock when the event ends.",
      },
      {
        had: { signUpsOpen: "2027-03-01T09:00" },
        theirs: { signUpsOpen: null },
        mine: { signUpsOpen: "2027-03-01T10:00" },
        part: "signUps",
        said: /^Priya Raman changed when they open and lock\. They're open from the start/,
      },
      {
        theirs: { whoCanSignUp: w.types(actives) },
        mine: { whoCanSee: w.types(actives) },
        part: "audience",
        said: /^Priya Raman changed it\. Visibility: Everyone\. Sign-up access: Actives\. Calendar: [^.]+\.$/,
      },
      {
        theirs: { checkInOpens: "at-start" },
        mine: { checkInCloses: "halfway" },
        part: "checkIn",
        said: "changed when it opens and closes. It opens at the start and closes when the event ends.",
      },
      {
        had: { checkInCloses: "halfway" },
        theirs: { checkInCloses: "at-end" },
        mine: { checkInCloses: "30-before-end" },
        part: "checkIn",
        said: "changed when it opens and closes. It opens 30 minutes before and closes when the event ends.",
      },
      {
        theirs: { reminder: "2-hours-before" },
        mine: { reminder: "24-hours-before" },
        part: "reminder",
        said: "changed it to 2 hours before.",
      },
      {
        theirs: { reminder: "none" },
        mine: { reminder: "24-hours-before" },
        part: "reminder",
        said: "turned it off.",
      },
    ];
    for (const { had, theirs, mine, part, said } of cases) {
      const shown = w.fields({ ...rest, ...had });
      const id = await w.make({ ...rest, ...had });
      const stale = w.openForm(w.ben, id, shown);
      await w.saved(w.openForm(w.priya, id, shown)(theirs));
      const before = await w.read(id);
      const audited = await w.audits();

      const r = await stale(mine);
      if (typeof said === "string") {
        refusedOver(r, part, `Priya Raman ${said}`, "Priya Raman");
      } else {
        expect(r.ok, JSON.stringify(r)).toBe(false);
        expect(r.fieldErrors[`changed.${part}`]?.[0]).toMatch(said);
        expect(Object.keys(r.fieldErrors).sort()).toEqual([
          `by.${part}`,
          `changed.${part}`,
        ]);
        expect(r.fieldErrors[`by.${part}`]).toEqual(["Priya Raman"]);
      }
      expect(await w.read(id)).toEqual(before);
      expect(await w.audits()).toBe(audited);
    }
  });

  it("Confirm who it's for says nobody is chosen when everything someone else chose has since been deleted", async () => {
    const w = await editors();
    const [group] = await w.db
      .insert(w.s.groups)
      .values({ name: "Crew" })
      .returning();
    const actives = await w.accountType("Active", 1);
    const id = await w.make();
    const stale = w.openForm(w.ben, id);
    await w.saved(
      w.openForm(
        w.priya,
        id,
      )({
        whoCanSee: {
          accountTypeIds: [],
          groupIds: [group!.id],
          positionIds: [],
        },
      }),
    );
    await w.db
      .update(w.s.groups)
      .set({ deletedAt: new Date() })
      .where(eq(w.s.groups.id, group!.id));

    const r = await stale({ whoCanSee: w.types(actives) });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.fieldErrors["changed.audience"]?.[0]).toContain(
      "Visibility: nobody chosen, since the group was deleted.",
    );
  });

  it("Confirm the note on who can see it and who can sign up names a position with its group when another has the same name, and just the name of one nobody else has", async () => {
    const w = await editors();
    const position = async (group: string, name: string) => {
      const [g] = await w.db
        .insert(w.s.groups)
        .values({ name: group })
        .returning();
      const [p] = await w.db
        .insert(w.s.positions)
        .values({ groupId: g!.id, name })
        .returning();
      return p!.id as string;
    };
    const east = await position("East House", "Warden");
    await position("West House", "Warden");
    const porter = await position("North House", "Porter");
    const positions = (...positionIds: string[]) => ({
      accountTypeIds: [],
      groupIds: [],
      positionIds,
    });
    const id = await w.make();
    const stale = w.openForm(w.ben, id);
    await w.saved(
      w.openForm(
        w.priya,
        id,
      )({
        whoCanSee: positions(east, porter),
        whoCanSignUp: positions(east),
      }),
    );

    const r = await stale({
      whoCanSee: w.types(await w.accountType("Active", 1)),
    });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    // The two under "Visibility" keep no order of their own.
    expect(r.fieldErrors["changed.audience"]?.[0]).toMatch(
      /Visibility: (Warden \(East House\), Porter|Porter, Warden \(East House\))\. Sign-up access: Warden \(East House\)\./,
    );
  });

  it("Confirm changing what you changed yourself in another window is refused as your own change", async () => {
    const w = await editors();
    const cases = [
      {
        theirs: { attendanceLimit: 20 },
        mine: { attendanceLimit: 25 },
        part: "attendanceLimit",
        said: "You changed it to 20 in another window.",
      },
      {
        theirs: { locations: [] },
        mine: { locations: [{ text: "Annex" }] },
        part: "locations",
        said: "You took it off in another window.",
      },
    ];
    for (const { theirs, mine, part, said } of cases) {
      const id = await w.make();
      const stale = w.openForm(w.ben, id);
      await w.saved(w.openForm(w.ben, id)(theirs));
      const before = await w.read(id);
      refusedOver(await stale(mine), part, said, "You");
      expect(await w.read(id)).toEqual(before);
    }
  });

  it("Confirm it says Someone else when two different people changed the event since, or you and another", async () => {
    const w = await editors();
    for (const [first, second] of [
      [w.priya, w.cam],
      [w.ben, w.priya],
    ] as const) {
      const id = await w.make();
      const stale = w.openForm(w.ben, id);
      await w.saved(w.openForm(first, id)({ locations: [{ text: "Dock 3" }] }));
      await w.saved(
        w.openForm(
          second,
          id,
          w.fields({ locations: [{ text: "Dock 3" }] }),
        )({ title: "Harbor cleanup" }),
      );
      refusedOver(
        await stale({ locations: [{ text: "Annex" }] }),
        "locations",
        "Someone else changed it to Dock 3.",
        "Someone else",
      );
    }
  });

  it("Confirm making the same change someone else made isn't refused, and their other changes stay", async () => {
    const w = await editors();
    const id = await w.make();
    const stale = w.openForm(w.ben, id);
    await w.saved(
      w.openForm(
        w.priya,
        id,
      )({
        title: "Harbor cleanup",
        locations: [{ text: "Dock 3" }],
      }),
    );
    await w.saved(stale({ title: "Harbor cleanup", attendanceLimit: 12 }));
    expect(await w.read(id)).toMatchObject({
      title: "Harbor cleanup",
      locations: ["Dock 3"],
      attendanceLimit: 12,
    });
  });

  it("Confirm start, end and all day count as one change", async () => {
    const w = await editors();
    for (const [theirs, mine] of [
      [{ ends: "2027-03-02T17:00" }, { starts: "2027-03-02T13:00" }],
      [
        { allDay: true, starts: "2027-03-02T00:00", ends: "2027-03-02T00:00" },
        { ends: "2027-03-02T17:00" },
      ],
    ]) {
      const id = await w.make();
      const stale = w.openForm(w.ben, id);
      await w.saved(w.openForm(w.priya, id)(theirs!));
      const before = await w.read(id);
      const r = await stale(mine!);
      expect(r.ok, JSON.stringify(r)).toBe(false);
      expect(r.fieldErrors["changed.times"]).toBeDefined();
      expect(await w.read(id)).toEqual(before);
    }
  });

  it("Confirm who can see it, who can sign up and the calendar count as one change, and a title change from an older form keeps the limit", async () => {
    const w = await editors();
    const actives = await w.accountType("Active", 1);
    const [meetings] = await w.db
      .insert(w.s.calendars)
      .values({ name: `Meetings ${randomUUID()}`, color: "blue" })
      .returning();
    const id = await w.make();
    const moving = w.openForm(w.ben, id);
    const renaming = w.openForm(w.cam, id);
    await w.saved(w.openForm(w.priya, id)({ whoCanSee: w.types(actives) }));

    const r = await moving({ calendarId: meetings!.id });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.fieldErrors["changed.audience"]).toBeDefined();
    expect((await w.read(id)).whoCanSee.accountTypeIds).toEqual([actives]);

    await w.saved(renaming({ title: "Harbor cleanup" }));
    expect(await w.read(id)).toMatchObject({
      title: "Harbor cleanup",
      whoCanSee: { accountTypeIds: [actives] },
    });
  });

  it("Confirm a wider audience for all dates never opens a date somebody limited further, and says how many kept their own", async () => {
    const w = await editors();
    const actives = await w.accountType("Active", 1);
    const pnms = await w.accountType("Potential New Member", 2);
    const both = w.types(actives, pnms);
    await w.make({
      repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 4 } },
      whoCanSee: both,
    });
    const ids = (
      (await w.db.select().from(w.s.events)) as {
        id: string;
        startsAt: Date;
      }[]
    )
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map((e) => e.id);
    const date = (day: string) =>
      w.fields({
        starts: `2027-03-${day}T14:00`,
        ends: `2027-03-${day}T16:00`,
        whoCanSee: both,
      });
    // One date fewer can see, and one fewer can sign up for.
    await w.saved(
      w.openForm(
        w.priya,
        ids[2]!,
        date("16"),
      )({
        whoCanSee: w.types(actives),
      }),
    );
    await w.saved(
      w.openForm(
        w.priya,
        ids[3]!,
        date("23"),
      )({
        whoCanSignUp: w.types(actives),
      }),
    );
    const third = await w.read(ids[2]!);
    const fourth = await w.read(ids[3]!);

    const r = await w.openForm(
      w.ben,
      ids[1]!,
      date("09"),
    )({ whoCanSee: "everyone" }, { applyTo: "all" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.keptOwn).toBe(2);
    for (const id of [ids[0]!, ids[1]!]) {
      expect((await w.read(id)).whoCanSee).toBe("everyone");
    }
    expect(await w.read(ids[2]!)).toEqual(third);
    expect(await w.read(ids[3]!)).toEqual(fourth);
  });

  it("Confirm a tab opened before forms said what they showed is refused after another member's change in the last day, and saves otherwise", async () => {
    const w = await editors();
    const old = (who: { memberId: string }, id: string, title: string) => {
      w.later();
      return w.actions.updateEvent(w.db, who, {
        ...w.fields({ title }),
        id,
        loaded: null,
      });
    };
    const refused = { ok: false, fieldErrors: { "": [RELOAD] } };
    const id = await w.make();
    w.later(48 * HOUR);
    await w.saved(w.openForm(w.priya, id)({ title: "Harbor cleanup" }));

    expect(await old(w.ben, id, "Park cleanup")).toMatchObject(refused);
    expect((await w.read(id)).title).toBe("Harbor cleanup");
    w.later(25 * HOUR);
    await w.saved(old(w.ben, id, "Park cleanup"));
    // Their own change just now doesn't count against them.
    await w.saved(old(w.ben, id, "Lake cleanup"));
    expect((await w.read(id)).title).toBe("Lake cleanup");
  });

  it("Confirm an old tab whose audience or calendar differs from what's saved is refused, however long ago it changed", async () => {
    const w = await editors();
    const actives = await w.accountType("Active", 1);
    const [meetings] = await w.db
      .insert(w.s.calendars)
      .values({ name: `Meetings ${randomUUID()}`, color: "blue" })
      .returning();
    for (const theirs of [
      { whoCanSee: w.types(actives) },
      { whoCanSignUp: w.types(actives) },
      { calendarId: meetings!.id },
    ]) {
      const id = await w.make();
      await w.saved(w.openForm(w.priya, id)(theirs));
      w.later(48 * HOUR);
      const before = await w.read(id);
      const r = await w.actions.updateEvent(w.db, w.ben, {
        ...w.fields({ title: "Park cleanup" }),
        id,
        loaded: null,
      });
      expect(r, JSON.stringify(theirs)).toMatchObject({
        ok: false,
        fieldErrors: { "": [RELOAD] },
      });
      expect(await w.read(id)).toEqual(before);
    }
  });
});

describe("A requirement listed twice in one credit list", () => {
  const TWICE = "This requirement is already on the list. Choose another one.";

  it("Confirm the second row is refused when creating and when changing an event, one requirement may be in two lists, and an event already holding it twice keeps both and can still be saved", async () => {
    const w = await world();
    const row = (credit: string) => ({ requirementId: w.service, credit });
    const refused = (list: string) => ({
      ok: false,
      error: "invalid-input",
      fieldErrors: { [`${list}.1.requirementId`]: [TWICE] },
    });
    const events = async () =>
      ((await w.db.select().from(w.s.events)) as unknown[]).length;
    for (const list of ["attendCredit", "runCredit", "driverCredit"]) {
      expect(await w.create({ [list]: [row("2h"), row("1h")] })).toMatchObject(
        refused(list),
      );
    }
    expect(await events()).toBe(0);

    const made = await w.create({ driverCredit: [row("1h")] });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const id = made.data.id as string;
    const change = (over: Record<string, unknown>) =>
      w.actions.updateEvent(w.db, w.actor, { ...w.base(over), id });
    for (const list of ["attendCredit", "driverCredit"]) {
      expect(await change({ [list]: [row("2h"), row("1h")] })).toMatchObject(
        refused(list),
      );
    }
    expect((await w.get(id)).attendCredit).toHaveLength(1);

    // Saved twice from before it was refused.
    await w.db.insert(w.s.eventCredits).values({
      eventId: id,
      kind: "attending",
      position: 1,
      requirementId: w.service,
      amount: 60,
    });
    const both = [row("2h"), row("1h")];
    const renamed = await change({
      title: "Harbor cleanup",
      attendCredit: both,
      driverCredit: [row("1h")],
    });
    expect(renamed.ok, JSON.stringify(renamed)).toBe(true);
    const event = await w.get(id);
    expect(event.title).toBe("Harbor cleanup");
    expect(event.attendCredit.map((c: { amount: number }) => c.amount)).toEqual(
      [120, 60],
    );
  });
});

describe("A calendar deleted while an event's form is open", () => {
  it("Confirm the refusal says Someone else, even when one named person has edited the event since", async () => {
    const w = await editors();
    await w.db
      .insert(w.s.featureSwitches)
      .values({ name: "month-calendar", state: "everyone" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const calendars = await load("@root/server/actions/calendars.ts");
    const calendar = async (name: string) =>
      (
        await w.db
          .insert(w.s.calendars)
          .values({ name, color: "blue" })
          .returning()
      )[0]!.id as string;
    const meetings = await calendar(`Meetings ${randomUUID()}`);
    const socials = await calendar(`Socials ${randomUUID()}`);
    const shown = w.fields({ calendarId: meetings });
    const id = await w.make({ calendarId: meetings });
    const stale = w.openForm(w.ben, id, shown);
    await w.saved(w.openForm(w.priya, id, shown)({ title: "Harbor cleanup" }));
    w.later();
    const manager = await w.grantedOnly("manage-calendars");
    const gone = await calendars.deleteCalendar(
      w.db,
      { memberId: manager.id },
      { id: meetings },
    );
    expect(gone.ok, JSON.stringify(gone)).toBe(true);

    const r = await stale({ calendarId: socials });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.fieldErrors["changed.audience"]?.[0]).toMatch(
      /^Someone else changed it\./,
    );
    expect(r.fieldErrors["by.audience"]).toEqual(["Someone else"]);
  });
});
