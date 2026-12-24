import { afterEach, beforeEach, expect, it } from "vitest";
import {
  createRequirement,
  describeTargetChange,
  removeOverride,
  setOverride,
  updateRequirement,
} from "@/server/actions/requirements.ts";
import {
  accountTypes,
  admins,
  featureSwitches,
  memberAccountTypes,
  members,
  requirementOverrides,
  terms,
} from "@/server/db/schema.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  effectiveTarget,
  effectiveTargets,
  listOverrides,
} from "@/server/requirements.ts";
import { createTestDb } from "../support/db.ts";

// Amounts and adjustments are stored in the requirement's unit (minutes for
// hours, a number for a count), so changing how a requirement is counted
// can't keep them: an 8h adjustment would read as a count of 480.
let t: Awaited<ReturnType<typeof createTestDb>>;
const saved = { ...process.env };
beforeEach(async () => {
  t = await createTestDb();
  clearSwitchCache();
  delete process.env.APP_SWITCHES;
});
afterEach(async () => {
  process.env = { ...saved };
  unpinClock();
  await t.close();
});

async function world() {
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      requirementsStartOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const [type] = await t.db
    .insert(accountTypes)
    .values({ name: "Active", pluralName: "Actives" })
    .returning();
  const [officer, member] = await t.db
    .insert(members)
    .values([
      { firstName: "Avery", lastName: "Lin" },
      { firstName: "Jordan", lastName: "Lee" },
    ])
    .returning();
  await t.db.insert(admins).values({ memberId: officer!.id });
  await t.db.insert(memberAccountTypes).values({
    memberId: member!.id,
    termId: term!.id,
    accountTypeId: type!.id,
  });
  await t.db
    .insert(featureSwitches)
    .values({ name: "requirements", state: "everyone" });
  const actor = { memberId: officer!.id };
  const made = await createRequirement(t.db, actor, {
    name: "Service",
    kind: "hours",
    targets: [{ accountTypeId: type!.id, amount: "15" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const id = made.data.id;
  const adjusted = await setOverride(t.db, actor, {
    requirementId: id,
    memberId: member!.id,
    amount: "8",
    reason: "Studying abroad until April",
  });
  if (!adjusted.ok) throw new Error(JSON.stringify(adjusted));
  const asCount = {
    id,
    name: "Service",
    kind: "count" as const,
    targets: [{ accountTypeId: type!.id, amount: "6" }],
  };
  return { t, term: term!, member: member!, actor, id, asCount };
}

it("drops adjustments when how the requirement is counted changes", async () => {
  const w = await world();
  expect(await effectiveTarget(t.db, w.id, w.term.id, w.member.id)).toEqual({
    amount: 480,
    source: "override",
  });
  const r = await updateRequirement(t.db, w.actor, w.asCount);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  expect(await effectiveTarget(t.db, w.id, w.term.id, w.member.id)).toEqual({
    amount: 6,
    source: "account-type",
  });
});

it("counts an adjusted member as affected when how it's counted changes", async () => {
  const w = await world();
  const r = await describeTargetChange(t.db, w.actor, w.asCount);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  if (!r.ok) return;
  // The adjusted member is listed apart: the type's row is about members who
  // owe its amount.
  expect(r.data.members).toBe(1);
  expect(r.data.changes[0]!.members).toEqual([]);
  expect(r.data.unadjusted?.map((m) => m.id)).toEqual([w.member.id]);
});

it("counts who would be behind without the adjustment a new kind drops", async () => {
  const w = await world();
  // Most of the term has gone by, and nobody has any credit.
  pinClock(new Date("2027-05-01T12:00:00Z"));
  const adjusted = await setOverride(t.db, w.actor, {
    requirementId: w.id,
    memberId: w.member.id,
    amount: "0",
    reason: "Studying abroad until April",
  });
  expect(adjusted.ok, JSON.stringify(adjusted)).toBe(true);
  // Adjusted to 0 they've met it; asked for 6 again, they're behind.
  const r = await describeTargetChange(t.db, w.actor, w.asCount);
  expect(r).toMatchObject({ ok: true, data: { moreBehind: 1 } });
  const same = await describeTargetChange(t.db, w.actor, {
    ...w.asCount,
    kind: "hours",
    targets: [
      { accountTypeId: w.asCount.targets[0]!.accountTypeId, amount: "20" },
    ],
  });
  expect(same).toMatchObject({ ok: true, data: { moreBehind: 0 } });
});

it("leaves members removed from the chapter out of who a change affects", async () => {
  const w = await world();
  const [staying, removed] = await t.db
    .insert(members)
    .values([
      { firstName: "Sam", lastName: "Ortiz" },
      { firstName: "Riley", lastName: "Park", removedAt: new Date() },
    ])
    .returning();
  const typeId = w.asCount.targets[0]!.accountTypeId;
  await t.db.insert(memberAccountTypes).values(
    [staying!, removed!].map((m) => ({
      memberId: m.id,
      termId: w.term.id,
      accountTypeId: typeId,
    })),
  );
  const r = await describeTargetChange(t.db, w.actor, {
    ...w.asCount,
    kind: "hours",
    targets: [{ accountTypeId: typeId, amount: "20" }],
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  if (!r.ok) return;
  expect(r.data.members).toBe(1);
  expect(r.data.changes[0]!.members.map((m) => m.id)).toEqual([staying!.id]);
  const all = await effectiveTargets(t.db, w.id, w.term.id);
  expect(all.has(removed!.id)).toBe(false);
  expect(all.has(staying!.id)).toBe(true);
  const refused = await setOverride(t.db, w.actor, {
    requirementId: w.id,
    memberId: removed!.id,
    amount: "4",
    reason: "Joined late",
  });
  expect(refused.ok).toBe(false);
  // An adjustment made before they were removed stays out of sight too.
  await t.db.insert(requirementOverrides).values({
    requirementId: w.id,
    termId: w.term.id,
    memberId: removed!.id,
    amount: 240,
    reason: "Joined late",
  });
  const listed = await listOverrides(t.db, w.actor, w.id, w.term.id);
  expect(listed.map((o) => o.memberId)).not.toContain(removed!.id);
  const unadjusted = await removeOverride(t.db, w.actor, {
    requirementId: w.id,
    memberId: removed!.id,
  });
  expect(unadjusted.ok).toBe(false);
});

it("asks first when a kind change would only remove adjustments", async () => {
  const w = await world();
  // A member with no account type can be adjusted too.
  const [outsider] = await t.db
    .insert(members)
    .values({ firstName: "Sam", lastName: "Ortiz" })
    .returning();
  await setOverride(t.db, w.actor, {
    requirementId: w.id,
    memberId: outsider!.id,
    amount: "4",
    reason: "Joined late",
  });
  // No account type owes it any more, so only the adjustments are left.
  const cleared = await updateRequirement(t.db, w.actor, {
    ...w.asCount,
    kind: "hours",
    targets: [],
  });
  expect(cleared.ok, JSON.stringify(cleared)).toBe(true);
  const r = await describeTargetChange(t.db, w.actor, {
    ...w.asCount,
    targets: [],
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  if (!r.ok) return;
  expect(r.data.members).toBe(2);
  expect(r.data.changes).toEqual([]);
  expect(r.data.unadjusted?.map((m) => m.id).sort()).toEqual(
    [w.member.id, outsider!.id].sort(),
  );
});
