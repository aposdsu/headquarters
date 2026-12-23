import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { addCredit } from "@/server/actions/credit.ts";
import {
  createRequirement,
  deleteRequirement,
  describeRequirementDelete,
  updateRequirement,
} from "@/server/actions/requirements.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  auditLog,
  credits,
  featureSwitches,
  members,
  requirementParts,
  terms,
} from "@/server/db/schema.ts";
import { deleteTerm } from "@/server/actions/terms.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { memberProgress } from "@/server/progress.ts";
import { listRequirements } from "@/server/requirements.ts";
import { createTestDb } from "../support/db.ts";

// The parts of the requirement model the acceptance tests can't reach
// before credit exists: credit counted for the delete confirmation, credit
// kept when a part is renamed, and a double submit making one requirement.

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
let termId: string;
let savedSwitches: string | undefined;

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member.id });
  actor = { memberId: member.id };
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  termId = term.id;
  await t.db
    .insert(featureSwitches)
    .values({ name: "requirements", state: "everyone" });
});
afterEach(async () => {
  unpinClock();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

async function make(input: Record<string, unknown> = {}) {
  const r = await createRequirement(t.db, actor, {
    name: "Service",
    kind: "hours",
    ...input,
  });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.id;
}

async function credit(requirementId: string, memberId: string, amount = 60) {
  await t.db
    .insert(credits)
    .values({ requirementId, termId, memberId, amount });
}

async function member(lastName: string) {
  const [m] = await t.db
    .insert(members)
    .values({ firstName: "Test", lastName })
    .returning();
  return m.id;
}

it("counts every credit and the members who have them before deleting, then deletes the credit with it", async () => {
  const id = await make();
  const [a, b] = [await member("A"), await member("B")];
  await credit(id, a);
  await credit(id, a);
  await credit(id, b);
  expect(await describeRequirementDelete(t.db, actor, { id })).toEqual({
    ok: true,
    data: {
      credits: 3,
      members: 2,
      events: 0,
      upcomingMainEvents: 0,
      calendar: { name: expect.any(String), whoLosesIt: "everyone" },
    },
  });
  expect((await deleteRequirement(t.db, actor, { id })).ok).toBe(true);
  expect(await t.db.select().from(credits)).toEqual([]);
});

it("writes no audit entry for what deleting would change, and one for each change", async () => {
  const id = await make();
  await describeRequirementDelete(t.db, actor, { id });
  await deleteRequirement(t.db, actor, { id });
  expect((await t.db.select().from(auditLog)).map((e) => e.action)).toEqual([
    "requirements.create",
    "requirements.delete",
  ]);
});

it("makes one requirement when the same form is sent twice", async () => {
  const id = "0d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10";
  await make({ id, parts: ["Campus"] });
  await make({ id, parts: ["Campus"] });
  expect(await listRequirements(t.db)).toEqual([
    expect.objectContaining({ id, parts: ["Campus"] }),
  ]);
});

it("keeps a part's credit when it's renamed, and keeps the credit with the requirement when a part is removed", async () => {
  const id = await make({ parts: ["Campus", "Community"] });
  const parts = await t.db
    .select()
    .from(requirementParts)
    .where(eq(requirementParts.requirementId, id))
    .orderBy(requirementParts.position);
  const m = await member("A");
  await t.db.insert(credits).values([
    { requirementId: id, termId, memberId: m, amount: 60, partId: parts[0].id },
    { requirementId: id, termId, memberId: m, amount: 30, partId: parts[1].id },
  ]);
  const r = await updateRequirement(t.db, actor, {
    id,
    name: "Service",
    kind: "hours",
    parts: [{ id: parts[0].id, name: "On campus" }, "Chapter"],
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  expect((await listRequirements(t.db))[0].parts).toEqual([
    "On campus",
    "Chapter",
  ]);
  const left = await t.db.select().from(credits).orderBy(credits.amount);
  expect(left.map((c) => [c.amount, c.partId])).toEqual([
    [30, null],
    [60, parts[0].id],
  ]);
});

it("refuses to change how a requirement is counted once members have credit for it", async () => {
  const id = await make();
  await credit(id, await member("A"));
  const r = await updateRequirement(t.db, actor, {
    id,
    name: "Service",
    kind: "count",
  });
  expect(r).toMatchObject({ ok: false, error: "invalid-input" });
  expect((await listRequirements(t.db))[0].kind).toBe("hours");
});

it("starts with no cap when a new requirement blocks hand entry, and none for a percentage", async () => {
  await make({ name: "Meetings", kind: "percentage", cap: "5" });
  await make({ name: "Service", blockHandCredit: true, cap: "5h" });
  expect((await listRequirements(t.db)).map((r) => r.cap)).toEqual([
    null,
    null,
  ]);
});

it("keeps the cap when hand entry is blocked, so credit already added doesn't start counting in full", async () => {
  const id = await make({ cap: "5h" });
  const m = await member("A");
  await credit(id, m, 480);
  const counted = async () =>
    (await memberProgress(t.db, { memberId: m, termId }))[0]!.term;
  expect(await counted()).toBe(300);

  // The form hides the cap field while the box is ticked, and sends none.
  const save = async (input: Record<string, unknown>) => {
    const r = await updateRequirement(t.db, actor, {
      id,
      name: "Service",
      kind: "hours",
      ...input,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return (await listRequirements(t.db))[0]!;
  };
  expect(await save({ blockHandCredit: true, cap: null })).toMatchObject({
    blockHandCredit: true,
    cap: 300,
  });
  expect(await counted()).toBe(300);
  // Changing it while blocked isn't possible, and unticking brings it back.
  expect((await save({ blockHandCredit: true, cap: "9h" })).cap).toBe(300);
  expect((await save({ blockHandCredit: false, cap: "5h" })).cap).toBe(300);
  // Emptying the field while it's there still removes it.
  expect((await save({ blockHandCredit: false, cap: null })).cap).toBeNull();
});

it("drops the cap when how it's counted changes while hand entry is blocked", async () => {
  // 5h is stored as 300 minutes, which would read as a count of 300.
  const id = await make({ cap: "5h" });
  for (const kind of ["count", "percentage"]) {
    const r = await updateRequirement(t.db, actor, {
      id,
      name: "Service",
      kind,
      blockHandCredit: true,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await listRequirements(t.db))[0]!.cap).toBeNull();
  }
});

it("hands out colors evenly once all eight are used", async () => {
  for (let i = 0; i < 9; i++) await make({ name: `R${i}` });
  const colors = (await listRequirements(t.db)).map((r) => r.color);
  // All eight once, then Blue again (the clock is pinned, so the list's
  // order isn't the order they were made in).
  expect(new Set(colors).size).toBe(8);
  expect(colors.filter((c) => c === "blue")).toHaveLength(2);
});

it("refuses to delete a term that requirements are set for, saying so, instead of failing", async () => {
  await make();
  await t.db
    .insert(featureSwitches)
    .values({ name: "chapter-setup", state: "everyone" });
  // The chapter moves on, so Spring 2027 is no longer current.
  await t.db.update(terms).set({ isCurrent: false });
  await t.db.insert(terms).values({
    name: "Fall 2027",
    startsOn: "2027-08-23",
    endsOn: "2027-12-17",
    isCurrent: true,
  });
  const r = await deleteTerm(t.db, actor, { termId });
  expect(r).toMatchObject({ ok: false, error: "invalid-input" });
  if (r.ok || r.error !== "invalid-input") return;
  expect(r.fieldErrors.termId?.[0]).toMatch(/\b1 requirement\b/);
  expect(await listRequirements(t.db, termId)).toHaveLength(1);
});

it("adds credit sent twice with the same id once, with one audit entry", async () => {
  const requirementId = await make({ cap: "5h" });
  const [student] = await t.db
    .insert(members)
    .values({ firstName: "Jordan", lastName: "Lee" })
    .returning();
  const input = {
    id: "0b0c4a52-3c1f-4b57-9c52-4d0b2a1f7a10",
    requirementId,
    memberId: student.id,
    amount: "6h",
    note: "Tutoring",
  };
  const first = await addCredit(t.db, actor, input);
  const again = await addCredit(t.db, actor, input);
  expect(first).toMatchObject({
    ok: true,
    data: { entered: 360, counted: 300 },
  });
  expect(again).toMatchObject({
    ok: true,
    data: { entered: 360, counted: 300 },
  });
  expect(await t.db.select().from(credits)).toHaveLength(1);
  const entries = await t.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.recordId, input.id));
  expect(entries).toHaveLength(1);
});
