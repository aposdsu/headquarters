// Percentage requirements, server code: which events count, how many the member
// attended, how many they still need of those left, and who is behind or can't
// meet it. The screens are in percentage-progress.spec.ts and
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
//         total x percent, rounded up. behind: still needs more than half of
//         those left. cantMeet: still needs more than are left.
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
        behind: true,
        cantMeet: false,
      }),
    );
    expect(await w.row()).toEqual(
      expect.objectContaining({ kind: "percentage", status: "behind" }),
    );
  });

  it("Confirm a member who needs 2 of the last 3 meetings is behind", async () => {
    const w = await world();
    await w.events(7, w.attended);
    await w.events(2, w.missed);
    await w.events(3);
    expect(await w.figures()).toEqual(
      expect.objectContaining({
        attended: 7,
        needed: 9,
        left: 3,
        behind: true,
        cantMeet: false,
      }),
    );
    expect((await w.row()).status).toBe("behind");
  });

  it("Confirm a member who needs 1 of the last 5 meetings, or exactly half of those left, isn't behind", async () => {
    const w = await world();
    await w.events(11, w.attended);
    await w.events(5);
    expect(await w.figures()).toEqual(
      expect.objectContaining({
        attended: 11,
        needed: 12,
        left: 5,
        behind: false,
        cantMeet: false,
      }),
    );
    expect((await w.row()).status).toBe("on-pace");

    // 8 meetings, 6 needed, 4 attended: 2 of the 4 left is half, not more.
    const half = await world();
    await half.events(4, half.attended);
    await half.events(4);
    expect(await half.figures()).toEqual(
      expect.objectContaining({ needed: 6, left: 4, behind: false }),
    );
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
