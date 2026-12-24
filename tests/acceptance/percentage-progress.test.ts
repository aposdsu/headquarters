// Percentage requirements, server code: which events count, how many the member
// attended, how many they still need of those left, and who is behind (under the
// required percentage of the meetings held so far) or can't meet it. The screens are in percentage-progress.spec.ts and
// percentage-progress.alone.spec.ts. Vitest + PGlite.
//
// The interface these tests build to (written before any code):
//   server/progress.ts
//     percentageProgress(db, memberId, requirementId, termId)
//       -> { attended, total, left, needed, behind, cantMeet }
//         Counted events: this term's events whose main requirement (the first
//         attending credit) is the requirement, not cancelled, that the member
//         could sign up for, minus those where their decision is "excused" on
//         a done event. An event is done once its close is approved
//         (events.close_approved_at is set); only then do its "approved" and
//         "excused" decisions count. total is every counted event, attended
//         the done ones decided "approved", left the counted ones not done
//         (ended ones waiting to be closed or approved included). needed is
//         total x percent, rounded up. behind: attended less than the percentage
//         of the meetings held so far (total minus left), so nobody is behind
//         before the first one is done. cantMeet: still needs more than are
//         left.
//     memberProgress(...) has a row for a percentage requirement the member
//       owes, with status "behind", "on-pace", "met" or "cant-meet".
//   server/actions/chapter-settings.ts  changeChapterSettings accepts
//     { progressSoFar: boolean }; getChapterSettings reads it, false by default.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Opened = {
  db: any;
  client: any;
  close: () => Promise<void>;
};
/* eslint-enable @typescript-eslint/no-explicit-any */

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  (await load("server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

const NOW = new Date("2027-10-15T00:00:00Z");

type EventOver = {
  /** "done": the close is approved. "waiting": closed, not yet approved. */
  state?: "done" | "waiting" | "ended" | "coming";
  decision?: "approved" | "rejected" | "excused";
  cancelled?: boolean;
  whoCanSee?: string;
  whoCanSignUp?: string;
  /** Another requirement as the main one, with this one second. */
  secondTo?: string;
  starts?: string;
};

async function world(percent = 75) {
  (await load("server/clock.ts")).pinClock(NOW);
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Fall 2027",
    startsOn: "2027-09-01",
    requirementsStartOn: "2027-09-01",
    endsOn: "2027-12-15",
    isCurrent: true,
  });
  const type = (name: string, sortOrder: number, buildsOnId?: string) =>
    insert(s.accountTypes, {
      name,
      pluralName: `${name}s`,
      sortOrder,
      buildsOnId: buildsOnId ?? null,
    });
  const active = await type("Active", 1);
  const associate = await type("Associate", 2, active.id);
  const pledge = await type("Pledge", 3);

  await insert(s.featureSwitches, { name: "requirements", state: "everyone" });

  const requirement = async (name: string) => {
    const r = await insert(s.requirements, {
      name,
      color: "blue",
      kind: "percentage",
    });
    await db
      .insert(s.requirementTerms)
      .values({ requirementId: r.id, termId: term.id });
    await db.insert(s.requirementTargets).values({
      requirementId: r.id,
      termId: term.id,
      accountTypeId: active.id,
      amount: percent,
    });
    return r;
  };
  const meetings = await requirement("Meetings");

  let n = 0;
  const member = async (typeId: string = active.id) => {
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
    await db
      .insert(s.memberAccountTypes)
      .values({ memberId: m.id, termId: term.id, accountTypeId: typeId });
    return m;
  };
  const me = await member();

  const only = (typeId: string) => ({
    accountTypeIds: [typeId],
    groupIds: [],
    positionIds: [],
  });
  let day = 0;
  const event = async (over: EventOver = {}, memberId = me.id) => {
    const state = over.state ?? "coming";
    const month = state === "coming" ? "11" : "09";
    const starts = new Date(
      over.starts ??
        `2027-${month}-${String((day++ % 28) + 1).padStart(2, "0")}T18:00:00Z`,
    );
    const e = await insert(s.events, {
      title: `Event ${day}`,
      startsAt: starts,
      endsAt: new Date(starts.getTime() + 3_600_000),
      closedAt: state === "done" || state === "waiting" ? NOW : null,
      closeApprovedAt: state === "done" ? NOW : null,
      cancelledAt: over.cancelled ? NOW : null,
      whoCanSee: over.whoCanSee ? only(over.whoCanSee) : null,
      whoCanSignUp: over.whoCanSignUp ? only(over.whoCanSignUp) : null,
    });
    const credits = over.secondTo
      ? [over.secondTo, meetings.id]
      : [meetings.id];
    for (const [position, requirementId] of credits.entries()) {
      await db.insert(s.eventCredits).values({
        eventId: e.id,
        kind: "attending",
        position,
        requirementId,
        amount: 1,
      });
    }
    if (over.decision) {
      await db
        .insert(s.eventAttendanceDecisions)
        .values({ eventId: e.id, memberId, decision: over.decision });
    }
    return e;
  };
  /** Several events of one sort. */
  const events = async (count: number, over: EventOver = {}) => {
    for (let i = 0; i < count; i++) await event(over);
  };
  const attended: EventOver = { state: "done", decision: "approved" };
  const missed: EventOver = { state: "done" };

  const figures = async (memberId = me.id) => {
    const { percentageProgress } = await load("server/progress.ts");
    return percentageProgress(db, memberId, meetings.id, term.id);
  };
  const row = async (memberId = me.id) => {
    const { memberProgress } = await load("server/progress.ts");
    const rows = await memberProgress(db, { memberId, termId: term.id });
    return rows.find(
      (r: { requirementId: string }) => r.requirementId === meetings.id,
    );
  };

  return {
    ...t,
    s,
    insert,
    term,
    active,
    associate,
    pledge,
    meetings,
    requirement,
    member,
    me,
    event,
    events,
    attended,
    missed,
    figures,
    row,
  };
}

describe("Percentage requirement progress", () => {
  it("Confirm a member who attended 3 of the first 4 of 12 meetings, with 75% required, still needs 6 of the 8 left", async () => {
    const w = await world();
    await w.events(3, w.attended);
    await w.events(1, w.missed);
    await w.events(8);
    expect(await w.figures()).toEqual(
      expect.objectContaining({
        attended: 3,
        total: 12,
        left: 8,
        needed: 9,
        behind: false,
        cantMeet: false,
      }),
    );
    expect(await w.row()).toEqual(
      expect.objectContaining({ kind: "percentage", status: "on-pace" }),
    );
  });

  it("Confirm a member under the required percentage of the meetings held so far is behind while they can still make it up", async () => {
    const w = await world();
    await w.events(6, w.attended);
    await w.events(3, w.missed);
    await w.events(3);
    expect(await w.figures()).toEqual(
      expect.objectContaining({
        attended: 6,
        needed: 9,
        left: 3,
        behind: true,
        cantMeet: false,
      }),
    );
    expect((await w.row()).status).toBe("behind");
  });

  it("Confirm nobody is behind before the first meeting is done, however many the term still asks for", async () => {
    for (const percent of [75, 100]) {
      const w = await world(percent);
      await w.events(12);
      // One closed and waiting for its approval isn't held yet either.
      await w.events(1, { state: "waiting" });
      expect(await w.figures()).toEqual(
        expect.objectContaining({ total: 13, left: 13, behind: false }),
      );
      expect((await w.row()).status).toBe("on-pace");
    }
  });

  it("Confirm a member who missed the only meeting held so far is behind", async () => {
    // A low target too, where what's still needed is a small part of what's left.
    for (const percent of [75, 25]) {
      const w = await world(percent);
      await w.events(1, w.missed);
      await w.events(11);
      expect(await w.figures()).toEqual(
        expect.objectContaining({ attended: 0, left: 11, behind: true }),
      );
      expect((await w.row()).status).toBe("behind");
    }
  });

  it("Confirm a member who attended the only meeting held so far isn't behind", async () => {
    const w = await world();
    await w.events(1, w.attended);
    await w.events(11);
    expect(await w.figures()).toEqual(
      expect.objectContaining({ attended: 1, left: 11, behind: false }),
    );
    expect((await w.row()).status).toBe("on-pace");
  });

  it("Confirm a member who has attended every meeting so far isn't behind, even needing more than half of those left", async () => {
    const w = await world();
    await w.events(3, w.attended);
    await w.events(9);
    // 9 of 12 are needed: 6 of the 9 left.
    expect(await w.figures()).toEqual(
      expect.objectContaining({
        attended: 3,
        needed: 9,
        left: 9,
        behind: false,
      }),
    );
    expect((await w.row()).status).toBe("on-pace");
  });

  it("Confirm a member at exactly the required percentage of the meetings held so far isn't behind, and one just under it is", async () => {
    const { against } = await load("server/attendance.ts");
    // 1000 meetings held and 1000 left: 749 is 74.9% of them, 750 is 75%.
    const at = (attended: number) =>
      against(75, { total: 2000, attended, left: 1000 }).behind;
    expect(at(749), "74.9% of those held").toBe(true);
    expect(at(750), "75% of those held").toBe(false);
    // Exactly 56% of 25, which dividing the percentage first would miss.
    expect(
      against(56, { total: 50, attended: 14, left: 25 }).behind,
      "exactly 56% of those held",
    ).toBe(false);
  });

  it("Confirm the share of meetings attended so far isn't rounded before it's compared with the required percentage", async () => {
    // 2 of the 3 held is 66.7%.
    for (const [percent, behind] of [
      [67, true],
      [66, false],
    ] as const) {
      const w = await world(percent);
      await w.events(2, w.attended);
      await w.events(1, w.missed);
      await w.events(3);
      expect((await w.figures()).behind, `${percent}% required`).toBe(behind);
      expect((await w.row()).status, `${percent}% required`).toBe(
        behind ? "behind" : "on-pace",
      );
    }
  });

  it("Confirm excused meetings are left out of the meetings held so far", async () => {
    const w = await world();
    await w.events(3, w.attended);
    await w.events(1, w.missed);
    const toExcuse = await w.event(w.missed);
    await w.events(7);
    // 3 of 5 held is 60%.
    expect((await w.row()).status).toBe("behind");

    // Excused from one, 3 of 4 is 75%.
    await w.db
      .insert(w.s.eventAttendanceDecisions)
      .values({ eventId: toExcuse.id, memberId: w.me.id, decision: "excused" });
    expect((await w.figures()).behind).toBe(false);
    expect((await w.row()).status).toBe("on-pace");
  });

  it("Confirm a required percentage changed partway through the term moves who is behind the next time it's read, both ways", async () => {
    const w = await world();
    await w.events(3, w.attended);
    await w.events(1, w.missed);
    await w.events(8);
    const require = (amount: number) =>
      w.db
        .update(w.s.requirementTargets)
        .set({ amount })
        .where(eq(w.s.requirementTargets.requirementId, w.meetings.id));
    expect((await w.row()).status).toBe("on-pace");

    await require(80);
    expect((await w.figures()).behind).toBe(true);
    expect((await w.row()).status).toBe("behind");

    await require(70);
    expect((await w.figures()).behind).toBe(false);
    expect((await w.row()).status).toBe("on-pace");
  });

  it("Confirm the requirement's progress table and its behind count go by the meetings held so far", async () => {
    const w = await world();
    const under = await w.member();
    const all = await w.member();
    const held = [];
    for (let i = 0; i < 4; i++) held.push(await w.event({ state: "done" }));
    await w.events(8);
    // Of the 4 held: 3 is the required 75%, 2 is under it, 4 is all of them.
    for (const [who, count] of [
      [w.me, 3],
      [under, 2],
      [all, 4],
    ] as const) {
      for (const e of held.slice(0, count)) {
        await w.db
          .insert(w.s.eventAttendanceDecisions)
          .values({ eventId: e.id, memberId: who.id, decision: "approved" });
      }
    }
    const { requirementProgress, behindCounts } =
      await load("server/progress.ts");
    const rows = await requirementProgress(w.db, {
      requirementId: w.meetings.id,
      termId: w.term.id,
    });
    expect(
      Object.fromEntries(
        rows.map((r: { memberId: string; status: string }) => [
          r.memberId,
          r.status,
        ]),
      ),
    ).toEqual({
      [w.me.id]: "on-pace",
      [under.id]: "behind",
      [all.id]: "on-pace",
    });
    const counts = await behindCounts(w.db, w.term.id, [w.meetings.id]);
    expect(counts.get(w.meetings.id)).toBe(1);
  });

  it("Confirm a member who needs more meetings than are left can't meet it, and one who needs every one left still can", async () => {
    const w = await world();
    await w.events(4, w.missed);
    await w.events(8);
    expect(await w.figures()).toEqual(
      expect.objectContaining({
        attended: 0,
        needed: 9,
        left: 8,
        cantMeet: true,
      }),
    );
    // Can't meet is said in place of Behind.
    expect((await w.row()).status).toBe("cant-meet");

    const just = await world();
    await just.events(1, just.attended);
    await just.events(3, just.missed);
    await just.events(8);
    expect(await just.figures()).toEqual(
      expect.objectContaining({ attended: 1, left: 8, cantMeet: false }),
    );
  });

  it("Confirm a member who has attended enough shows as met", async () => {
    const w = await world();
    await w.events(9, w.attended);
    await w.events(3);
    expect(await w.figures()).toEqual(
      expect.objectContaining({
        attended: 9,
        needed: 9,
        behind: false,
        cantMeet: false,
      }),
    );
    expect((await w.row()).status).toBe("met");
  });

  it("Confirm events the member couldn't sign up for, and cancelled events, don't count", async () => {
    const w = await world();
    await w.events(2, w.attended);
    await w.events(2);
    await w.events(1, { whoCanSignUp: w.pledge.id });
    await w.events(1, { state: "done", whoCanSignUp: w.pledge.id });
    await w.events(1, { whoCanSee: w.pledge.id });
    await w.events(1, { cancelled: true });
    await w.events(1, { state: "ended", cancelled: true });
    expect(await w.figures()).toEqual(
      expect.objectContaining({ attended: 2, total: 4, left: 2, needed: 3 }),
    );
  });

  it("Confirm a meeting the member organises or chairs counts for them even when its audiences leave them out", async () => {
    const w = await world();
    // Organisers and chairs can always see and join the event they run.
    const shut = { whoCanSee: w.pledge.id, whoCanSignUp: w.pledge.id };
    const organised = await w.event({
      ...shut,
      state: "done",
      decision: "approved",
    });
    await w.db
      .update(w.s.events)
      .set({ organiserMemberId: w.me.id })
      .where(eq(w.s.events.id, organised.id));
    const chaired = await w.event(shut);
    await w.db
      .insert(w.s.eventChairs)
      .values({ eventId: chaired.id, memberId: w.me.id });
    await w.events(1, shut);

    expect(await w.figures()).toEqual(
      expect.objectContaining({ attended: 1, total: 2, left: 1 }),
    );
    // Running an event opens it to nobody else.
    const peer = await w.member();
    expect(await w.figures(peer.id)).toEqual(
      expect.objectContaining({ total: 0, left: 0 }),
    );
  });

  it("Confirm an event open to an account type counts for members of a type that builds on it", async () => {
    const w = await world();
    const child = await w.member(w.associate.id);
    await w.events(2, { whoCanSignUp: w.active.id });
    expect(await w.figures(child.id)).toEqual(
      expect.objectContaining({ total: 2, left: 2, needed: 2 }),
    );
  });

  it("Confirm only this term's events with the requirement as their main one count", async () => {
    const w = await world();
    const other = await w.requirement("Fellowship");
    await w.events(2);
    await w.events(1, { secondTo: other.id });
    await w.events(1, { starts: "2027-05-10T18:00:00Z", state: "done" });
    await w.events(1, { starts: "2028-02-10T18:00:00Z" });
    expect(await w.figures()).toEqual(
      expect.objectContaining({ total: 2, left: 2 }),
    );
  });

  it("Confirm a meeting the member is excused from is taken off both their total and what they need", async () => {
    const w = await world();
    await w.events(2, w.attended);
    await w.events(6);
    const excused = await w.event({ state: "done" });
    expect(await w.figures()).toEqual(
      expect.objectContaining({ total: 9, needed: 7, left: 6 }),
    );
    await w.db
      .insert(w.s.eventAttendanceDecisions)
      .values({ eventId: excused.id, memberId: w.me.id, decision: "excused" });
    expect(await w.figures()).toEqual(
      expect.objectContaining({
        attended: 2,
        total: 8,
        needed: 6,
        left: 6,
      }),
    );
    // Someone else's excuse changes nothing for another member.
    const peer = await w.member();
    expect(await w.figures(peer.id)).toEqual(
      expect.objectContaining({ total: 9, needed: 7 }),
    );
  });

  it("Confirm attendance and excuses count only once the event's close is approved, and until then the event is still left", async () => {
    const w = await world();
    await w.events(1, w.attended);
    await w.events(1, { state: "waiting", decision: "approved" });
    await w.events(1, { state: "waiting", decision: "excused" });
    await w.events(1, { state: "ended", decision: "approved" });
    await w.events(1, { state: "ended" });
    await w.events(1);
    expect(await w.figures()).toEqual(
      expect.objectContaining({ attended: 1, total: 6, left: 5 }),
    );
  });

  it("Confirm a rejected attendance on a done event counts toward the total but not as attended", async () => {
    const w = await world();
    await w.events(1, { state: "done", decision: "rejected" });
    await w.events(1);
    expect(await w.figures()).toEqual(
      expect.objectContaining({ attended: 0, total: 2, left: 1 }),
    );
  });

  it("Confirm a required percentage that comes to part of a meeting is rounded up", async () => {
    const w = await world();
    await w.events(10);
    expect((await w.figures()).needed).toBe(8);
  });
});

describe("A required percentage of 0", () => {
  it("Confirm a type that builds on another can be set to 0%, keeps the requirement owing 0, and shows as met", async () => {
    const w = await world();
    const actions = await load("server/actions/requirements.ts");
    const { listTargets, effectiveTarget } = await load(
      "server/requirements.ts",
    );
    const officer = await w.member();
    const role = await w.insert(w.s.roles, { name: "Requirements officer" });
    await w.db
      .insert(w.s.rolePermissions)
      .values({ roleId: role.id, permission: "set-requirements" });
    await w.db
      .insert(w.s.grants)
      .values({ roleId: role.id, termId: w.term.id, memberId: officer.id });
    const child = await w.member(w.associate.id);
    await w.events(2, w.missed);
    await w.events(2);

    const saved = await actions.setRequirementTargets(
      w.db,
      { memberId: officer.id },
      {
        id: w.meetings.id,
        targets: [
          { accountTypeId: w.active.id, amount: "75" },
          { accountTypeId: w.associate.id, amount: "0" },
        ],
      },
    );
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    const targets = await listTargets(w.db, w.meetings.id, w.term.id);
    expect(
      targets.find(
        (r: { accountTypeId: string }) => r.accountTypeId === w.associate.id,
      ),
    ).toEqual(expect.objectContaining({ own: 0, amount: 0 }));
    expect(
      await effectiveTarget(w.db, w.meetings.id, w.term.id, child.id),
    ).toEqual({ amount: 0, source: "account-type" });
    expect(await w.figures(child.id)).toEqual(
      expect.objectContaining({
        total: 4,
        needed: 0,
        behind: false,
        cantMeet: false,
      }),
    );
    expect(await w.row(child.id)).toEqual(
      expect.objectContaining({ status: "met" }),
    );
  });
});

describe('The "so far" view setting', () => {
  it("Confirm the 'so far' view starts off and only someone who can change chapter settings turns it on", async () => {
    const w = await world();
    const { getChapterSettings } = await load("server/chapter-settings.ts");
    const { changeChapterSettings } = await load(
      "server/actions/chapter-settings.ts",
    );
    expect((await getChapterSettings(w.db)).progressSoFar).toBe(false);

    const officer = await w.member();
    const refused = await changeChapterSettings(
      w.db,
      { memberId: officer.id },
      { progressSoFar: true },
    );
    expect(refused).toEqual({ ok: false, error: "forbidden" });

    const role = await w.insert(w.s.roles, { name: "Settings officer" });
    await w.db
      .insert(w.s.rolePermissions)
      .values({ roleId: role.id, permission: "change-chapter-settings" });
    await w.db
      .insert(w.s.grants)
      .values({ roleId: role.id, termId: w.term.id, memberId: officer.id });
    const changed = await changeChapterSettings(
      w.db,
      { memberId: officer.id },
      { progressSoFar: true },
    );
    expect(changed.ok, JSON.stringify(changed)).toBe(true);
    expect((await getChapterSettings(w.db)).progressSoFar).toBe(true);
  });
});

// Who could join an event is the event page's rule: someone who can edit its
// calendar (an editor of it, or Edit all calendars) sees and joins it whatever
// its audiences say, except that an event's own "who can sign up" still has to
// reach them; Manage calendars lets someone see every calendar but changes
// nothing about the event's own audience. Percentage progress counts exactly
// the events a member could join.
describe("Percentage progress counts every event a member could join", () => {
  type World = Awaited<ReturnType<typeof world>>;

  /** A calendar for the requirement that only pledges are in. */
  async function pledgeCalendar(w: World, name = "Meetings calendar") {
    const calendar = await w.insert(w.s.calendars, {
      name,
      color: "blue",
      requirementId: w.meetings.id,
    });
    await w.db
      .insert(w.s.calendarAudiences)
      .values({ calendarId: calendar.id, accountTypeId: w.pledge.id });
    return calendar;
  }

  async function holder(w: World, ...permissions: string[]) {
    const m = await w.member();
    const role = await w.insert(w.s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions)
      await w.db
        .insert(w.s.rolePermissions)
        .values({ roleId: role.id, permission });
    await w.db
      .insert(w.s.grants)
      .values({ roleId: role.id, termId: w.term.id, memberId: m.id });
    return { m, role };
  }

  /** The same figures on the screen's own row and in the percentage figures. */
  async function counted(w: World, memberId: string) {
    const f = await w.figures(memberId);
    const row = await w.row(memberId);
    expect(row.attendance.total, "the member's progress row").toBe(f.total);
    return { total: f.total, left: f.left };
  }

  it("Confirm a member who can edit every calendar has events outside their audience counted", async () => {
    const w = await world();
    const { m: editor } = await holder(w, "edit-all-calendars");
    const outsider = await w.member();
    await w.events(2);
    await w.events(2, { whoCanSee: w.pledge.id });
    await w.events(1, { whoCanSee: w.pledge.id, state: "done" });
    await w.events(1, { whoCanSee: w.pledge.id, cancelled: true });

    expect(await counted(w, editor.id)).toEqual({ total: 5, left: 4 });
    // Someone with no permission still has only the open events.
    expect(await counted(w, outsider.id)).toEqual({ total: 2, left: 2 });
  });

  it("Confirm a member who edits an event's calendar has its events counted when the calendar or the event leaves them out", async () => {
    const w = await world();
    const calendar = await pledgeCalendar(w);
    const byMember = await w.member();
    await w.db
      .insert(w.s.calendarEditors)
      .values({ calendarId: calendar.id, memberId: byMember.id });
    const { m: byRole, role } = await holder(w);
    await w.db
      .insert(w.s.calendarEditors)
      .values({ calendarId: calendar.id, roleId: role.id });
    const outsider = await w.member();
    // Left out by the calendar, and left out by the event itself.
    await w.events(2);
    await w.events(1, { whoCanSee: w.pledge.id });

    expect(await counted(w, byMember.id)).toEqual({ total: 3, left: 3 });
    expect(await counted(w, byRole.id)).toEqual({ total: 3, left: 3 });
    expect(await counted(w, outsider.id)).toEqual({ total: 0, left: 0 });
  });

  it("Confirm someone who edits an event's calendar still needs the event's own sign-up audience to reach them", async () => {
    const w = await world();
    const { m: editor } = await holder(w, "edit-all-calendars");
    await w.events(2, { whoCanSignUp: w.pledge.id });
    await w.events(1);
    expect(await counted(w, editor.id)).toEqual({ total: 1, left: 1 });
  });

  it("Confirm Manage calendars counts events on calendars they couldn't otherwise see, but not events whose own audience leaves them out", async () => {
    const w = await world();
    await pledgeCalendar(w);
    const { m: manager } = await holder(w, "manage-calendars");
    const outsider = await w.member();
    await w.events(2);
    await w.events(1, { whoCanSee: w.pledge.id });

    expect(await counted(w, manager.id)).toEqual({ total: 2, left: 2 });
    expect(await counted(w, outsider.id)).toEqual({ total: 0, left: 0 });
  });

  it("Confirm an event's organiser and chairs still have the events they run counted when its calendar and audiences leave them out", async () => {
    const w = await world();
    await pledgeCalendar(w);
    const shut = { whoCanSee: w.pledge.id, whoCanSignUp: w.pledge.id };
    const organiser = await w.member();
    const chair = await w.member();
    const organised = await w.event(shut);
    await w.db
      .update(w.s.events)
      .set({ organiserMemberId: organiser.id })
      .where(eq(w.s.events.id, organised.id));
    const chaired = await w.event(shut);
    await w.db
      .insert(w.s.eventChairs)
      .values({ eventId: chaired.id, memberId: chair.id });

    expect(await counted(w, organiser.id)).toEqual({ total: 1, left: 1 });
    expect(await counted(w, chair.id)).toEqual({ total: 1, left: 1 });
  });

  it("Confirm a member outside an event's audience with no special permission doesn't have it counted", async () => {
    const w = await world();
    const calendar = await pledgeCalendar(w);
    const other = await w.insert(w.s.calendars, {
      name: "Socials",
      color: "red",
    });
    const editsOther = await w.member();
    await w.db
      .insert(w.s.calendarEditors)
      .values({ calendarId: other.id, memberId: editsOther.id });
    const { m: unrelated } = await holder(w, "set-requirements");
    const plain = await w.member();
    await w.events(3);
    await w.events(1, { whoCanSee: w.pledge.id });
    await w.events(1, { state: "done", whoCanSee: w.pledge.id });

    for (const person of [plain, editsOther, unrelated]) {
      expect(await counted(w, person.id)).toEqual({ total: 0, left: 0 });
    }
    expect(calendar.id).toBeTruthy();
  });
});

// How many queries a member's progress makes must not grow with each
// percentage requirement or each earlier term: a requirement's events are
// read for every requirement at once and the audiences once per term, however
// many there are. Counted at the database driver, over the whole of
// memberProgress, with events in every requirement and every term so no
// shortcut for "nothing to count" hides a difference.
describe("Percentage progress reads the database a fixed number of times", () => {
  async function queriesFor(requirements: number, earlierTerms: number) {
    const w = await world();
    const reqs = [w.meetings];
    for (let i = 1; i < requirements; i++)
      reqs.push(await w.requirement(`Requirement ${i}`));

    const windows: { term: { id: string; startsOn: string } }[] = [
      { term: w.term as { id: string; startsOn: string } },
    ];
    for (let i = 0; i < earlierTerms; i++) {
      const year = 2026 - i;
      const term = await w.insert(w.s.terms, {
        name: `Earlier ${year}`,
        startsOn: `${year}-09-01`,
        requirementsStartOn: `${year}-09-01`,
        endsOn: `${year}-12-15`,
        isCurrent: false,
      });
      await w.db.insert(w.s.memberAccountTypes).values({
        memberId: w.me.id,
        termId: term.id,
        accountTypeId: w.active.id,
      });
      for (const r of reqs)
        await w.db
          .insert(w.s.requirementTerms)
          .values({ requirementId: r.id, termId: term.id });
      windows.push({ term: { id: term.id, startsOn: `${year}-09-01` } });
    }
    let day = 0;
    for (const { term } of windows) {
      const year = term.startsOn.slice(0, 4);
      for (const r of reqs) {
        const e = await w.insert(w.s.events, {
          title: `Counted ${++day}`,
          startsAt: new Date(
            `${year}-10-${String((day % 27) + 1).padStart(2, "0")}T18:00:00Z`,
          ),
          endsAt: new Date(
            `${year}-10-${String((day % 27) + 1).padStart(2, "0")}T19:00:00Z`,
          ),
          closedAt: new Date("2027-10-01T00:00:00Z"),
          closeApprovedAt: new Date("2027-10-01T00:00:00Z"),
          whoCanSee: {
            accountTypeIds: [w.active.id],
            groupIds: [],
            positionIds: [],
          },
        });
        await w.db.insert(w.s.eventCredits).values({
          eventId: e.id,
          kind: "attending",
          position: 0,
          requirementId: r.id,
          amount: 1,
        });
      }
    }

    // Count what the database driver is asked, from here on.
    const client = w.client;
    let count = 0;
    for (const method of ["query", "exec"]) {
      const original = client[method].bind(client);
      client[method] = (...args: unknown[]) => {
        count++;
        return original(...args);
      };
    }
    const { memberProgress } = await load("server/progress.ts");
    const rows = await memberProgress(w.db, {
      memberId: w.me.id,
      termId: w.term.id,
    });
    expect(
      rows.filter((r: { kind: string }) => r.kind === "percentage"),
    ).toHaveLength(requirements);
    expect(count, "queries made").toBeGreaterThan(0);
    return count;
  }

  it("Confirm four percentage requirements take no more queries than one", async () => {
    const one = await queriesFor(1, 1);
    const four = await queriesFor(4, 1);
    expect(four).toBeLessThanOrEqual(one);
  });

  it("Confirm three earlier terms take no more queries than one", async () => {
    const one = await queriesFor(1, 1);
    const three = await queriesFor(1, 3);
    expect(three).toBeLessThanOrEqual(one);
  });
});
