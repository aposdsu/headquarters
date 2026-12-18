// Acceptance tests for extra credit for chairs, server side. Vitest + PGlite.
// The form and the settings page are in chair-credit.alone.spec.ts (Playwright).
// Closing and reopening with chair credit already chosen are in closing.test.ts.
//
// The interface these tests build to:
//   server/actions/events.ts  createEvent and updateEvent also take
//     chairCredits?: { memberId, requirementId, amount }[]   amount in the requirement's
//     unit (minutes for hours), more than 0. While the chapter setting chairCredit is on
//     they replace the event's event_chair_credits rows; while it is off no rows are saved.
//     The save is refused (ok false, nothing changes) for a member who isn't one of the
//     event's chairs, a percentage requirement, or a requirement not set for the event's
//     term. Taking a chair off the event takes their rows with them.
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
const H = 60;

async function world({ chairCredit = true } = {}) {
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
  if (chairCredit) {
    await db
      .insert(s.chapterSettings)
      .values({ name: "chairCredit", value: "true" });
  }

  const reqActions = await load("@root/server/actions/requirements.ts");
  const actions = await load("@root/server/actions/events.ts");
  const closing = await load("@root/server/actions/closing.ts");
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
  const fellowship = await requirement("Fellowship");
  const percent = await requirement("Attendance", "percentage");
  // A requirement that exists but isn't set for the event's term.
  const elsewhere = await requirement("Brotherhood");
  await db
    .delete(s.requirementTerms)
    .where(eq(s.requirementTerms.requirementId, elsewhere));

  const creator = await grantedOnly("edit-all-calendars");
  const actor = { memberId: creator.id };
  const base = (over: Record<string, unknown> = {}) => ({
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId: service, credit: "2h" }],
    ...over,
  });
  const create = (over: Record<string, unknown> = {}) =>
    actions.createEvent(db, actor, base(over));
  const update = (id: string, over: Record<string, unknown> = {}) =>
    actions.updateEvent(db, actor, { ...base(over), id });
  const rows = async (eventId: string) =>
    (
      (await db
        .select()
        .from(s.eventChairCredits)
        .where(eq(s.eventChairCredits.eventId, eventId))) as {
        memberId: string;
        requirementId: string;
        amount: number;
      }[]
    ).map(({ memberId, requirementId, amount }) => ({
      memberId,
      requirementId,
      amount,
    }));
  const sorted = <T extends { memberId: string; requirementId: string }>(
    list: T[],
  ) =>
    [...list].sort((a, b) =>
      (a.memberId + a.requirementId).localeCompare(
        b.memberId + b.requirementId,
      ),
    );
  return {
    ...t,
    s,
    clock,
    closing,
    insert,
    member,
    service,
    fellowship,
    percent,
    elsewhere,
    creator,
    create,
    update,
    rows,
    sorted,
  };
}

describe("Extra credit for chairs on an event", () => {
  it("Confirm a chair can be given credit toward more than one requirement, and saving again replaces what was chosen", async () => {
    const w = await world();
    const chair = await w.member();
    const other = await w.member();
    const first = [
      { memberId: chair.id, requirementId: w.service, amount: H },
      { memberId: chair.id, requirementId: w.fellowship, amount: 30 },
    ];
    const made = await w.create({
      chairIds: [chair.id, other.id],
      chairCredits: first,
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    expect(w.sorted(await w.rows(made.data.id))).toEqual(w.sorted(first));

    const second = [
      { memberId: other.id, requirementId: w.service, amount: 2 * H },
    ];
    const saved = await w.update(made.data.id, {
      chairIds: [chair.id, other.id],
      chairCredits: second,
    });
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    expect(await w.rows(made.data.id)).toEqual(second);
  });

  it("Confirm choosing someone who isn't a chair, a percentage requirement or a requirement not set for the event's term is refused and nothing is saved", async () => {
    const w = await world();
    const chair = await w.member();
    const stranger = await w.member();
    const bad: [string, { memberId: string; requirementId: string }][] = [
      ["not a chair", { memberId: stranger.id, requirementId: w.service }],
      ["a percentage", { memberId: chair.id, requirementId: w.percent }],
      [
        "not set for the term",
        { memberId: chair.id, requirementId: w.elsewhere },
      ],
    ];
    const good = await w.create({ title: "Good", chairIds: [chair.id] });
    for (const [why, row] of bad) {
      const made = await w.create({
        title: why,
        chairIds: [chair.id],
        chairCredits: [{ ...row, amount: H }],
      });
      expect(made.ok, `create: ${why}`).toBe(false);
      const saved = await w.update(good.data.id, {
        chairIds: [chair.id],
        chairCredits: [{ ...row, amount: H }],
      });
      expect(saved.ok, `update: ${why}`).toBe(false);
    }
    const titles = (await w.db.select().from(w.s.events)).map(
      (e: { title: string }) => e.title,
    );
    expect(titles).toEqual(["Good"]);
    expect(await w.rows(good.data.id)).toEqual([]);
  });

  it("Confirm taking a chair off the event takes the credit chosen for them, and keeps everyone else's", async () => {
    const w = await world();
    const stays = await w.member();
    const leaves = await w.member();
    const keep = { memberId: stays.id, requirementId: w.service, amount: H };
    const made = await w.create({
      chairIds: [stays.id, leaves.id],
      chairCredits: [
        keep,
        { memberId: leaves.id, requirementId: w.service, amount: H },
        { memberId: leaves.id, requirementId: w.fellowship, amount: H },
      ],
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    expect(await w.rows(made.data.id)).toHaveLength(3);
    const saved = await w.update(made.data.id, {
      chairIds: [stays.id],
      chairCredits: [keep],
    });
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    expect(await w.rows(made.data.id)).toEqual([keep]);
  });

  it("Confirm while the chapter setting is off no chair credit is saved", async () => {
    const w = await world({ chairCredit: false });
    const chair = await w.member();
    const made = await w.create({
      chairIds: [chair.id],
      chairCredits: [
        { memberId: chair.id, requirementId: w.service, amount: H },
      ],
    });
    // Refusing or ignoring the rows are both fine; saving them is not.
    if (made.ok) expect(await w.rows(made.data.id)).toEqual([]);
    expect(await w.db.select().from(w.s.eventChairCredits)).toEqual([]);
  });
});

describe("Closing an event that has chair credit chosen on it", () => {
  async function closedWith(w: Awaited<ReturnType<typeof world>>) {
    const chair = await w.member();
    const noCredit = await w.member();
    const made = await w.create({
      chairIds: [chair.id, noCredit.id],
      chairCredits: [
        { memberId: chair.id, requirementId: w.service, amount: H },
      ],
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    // Move to after the event so it can be closed.
    w.clock.pinClock(new Date("2027-03-03T00:00:00Z"));
    return { chair, noCredit, id: made.data.id as string };
  }
  const creditsOf = async (w: Awaited<ReturnType<typeof world>>) =>
    (await w.db.select().from(w.s.credits)) as {
      memberId: string;
      requirementId: string;
      amount: number;
      source: string;
    }[];

  it("Confirm each chair gets exactly the credit chosen for them, once, and the organiser and other chairs get none for running it", async () => {
    const w = await world();
    const e = await closedWith(w);
    const r = await w.closing.closeEvent(
      w.db,
      { memberId: e.chair.id },
      { eventId: e.id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const rows = await creditsOf(w);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        memberId: e.chair.id,
        requirementId: w.service,
        amount: H,
        source: "event",
      }),
    );
    const again = await w.closing.closeEvent(
      w.db,
      { memberId: e.chair.id },
      { eventId: e.id },
    );
    expect(again.ok).toBe(false);
    expect(await creditsOf(w)).toHaveLength(1);
  });

  it("Confirm chair credit is written at the close itself when the chapter needs a second approval", async () => {
    const w = await world();
    await w.db
      .insert(w.s.chapterSettings)
      .values({ name: "closeNeedsApproval", value: "true" });
    const e = await closedWith(w);
    const r = await w.closing.closeEvent(
      w.db,
      { memberId: e.chair.id },
      { eventId: e.id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const [row] = await w.db
      .select()
      .from(w.s.events)
      .where(eq(w.s.events.id, e.id));
    expect(row.closeApprovedAt).toBeNull();
    const rows = await creditsOf(w);
    expect(rows.map((c) => [c.memberId, c.amount])).toEqual([[e.chair.id, H]]);
  });

  it("Confirm turning the setting off before the close writes no chair credit", async () => {
    const w = await world();
    const e = await closedWith(w);
    await w.db
      .update(w.s.chapterSettings)
      .set({ value: "false" })
      .where(eq(w.s.chapterSettings.name, "chairCredit"));
    // The rows are kept while it is off.
    expect(await w.rows(e.id)).toHaveLength(1);
    const r = await w.closing.closeEvent(
      w.db,
      { memberId: e.chair.id },
      { eventId: e.id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await creditsOf(w)).toEqual([]);
  });
});
