// Acceptance tests for required amounts by account type and for adjusting one
// member (the code's words: targets and overrides). Vitest + PGlite. The screens
// are in requirement-targets.spec.ts (Playwright).
//
// The interface these tests build to (written before any code):
//   server/actions/requirements.ts   (permission "set-requirements", feature switch "requirements")
//     setRequirementTargets(db, actor, { id, targets: { accountTypeId: string, amount: string | null }[] })
//         Sets the requirement's targets for the CURRENT term and replaces the
//         term's whole set: a type left out, or with amount null or "", has no
//         target of its own. amount is the text typed: a duration for hours, a
//         whole number for a count, 0 to 100 for a percentage. An id that isn't
//         an account type (a group or position id, say) -> invalid-input.
//         A bad amount -> invalid-input, fieldErrors.targets = ["Enter a length of time for Active, like 1:30 or 1h 30m."]
//     describeTargetChange(db, actor, { id, targets })  (same input, saves nothing)
//         -> data { members: number, changes: [{ accountTypeId, name, from, to, members: [{ id, name }] }] }
//         members: how many different members would owe a different amount,
//         counting members of a type that takes its amount from a changed one.
//         changes: one row per account type whose own target changes; from/to
//         are amounts in the kind's unit (minutes for hours) or null; the row's
//         members are that type's members this term. Nothing changes: { members: 0, changes: [] }.
//         keepOwn: how many adjusted members have an account type whose amount
//         changes (itself or through the type it builds on). They keep their own
//         amount, so they aren't in members or in any row. Left out when none.
//     setOverride(db, actor, { requirementId, memberId, amount: string, reason: string })
//         Current term only. Replaces an earlier override for the same member.
//         reason is required (fieldErrors.reason), amount is read like a target's (fieldErrors.amount).
//     removeOverride(db, actor, { requirementId, memberId })
//   server/requirements.ts
//     listTargets(db, requirementId, termId) -> one row per account type in the chapter's order:
//         { accountTypeId, own: number | null, amount: number | null, fromAccountTypeId: string | null }
//         own is what was set on that type; amount is what its members owe
//         (own, else the type it builds on, and so on up the chain, else null =
//         "doesn't owe it"); fromAccountTypeId is the type the amount came from
//         when it isn't the type's own, else null.
//     effectiveTarget(db, requirementId, termId, memberId) -> { amount: number | null, source: "account-type" | "inherited" | "override" | "none" }
//         what the member owes for that term: their override, else their
//         account type's amount that term. "none" with amount null: no
//         account type that term, or a type that doesn't owe it. Never holds a reason.
//     getOverride(db, viewer: { memberId }, requirementId, termId, memberId) -> null | { amount, setBy?, setAt?, reason? }
//         setBy, setAt and reason are in the result only when the viewer has
//         "set-requirements". The member themself gets { amount } and nothing else.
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

  const fall = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    requirementsStartOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    requirementsStartOn: "2027-01-19",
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
  // Account types in the chapter's order: Potential New Member, Active, then
  // Alumni (builds on Active) and Associate (builds on Alumni).
  const type = (name: string, sortOrder: number, buildsOnId?: string) =>
    insert(s.accountTypes, {
      name,
      pluralName: `${name}s`,
      sortOrder,
      buildsOnId: buildsOnId ?? null,
    });
  const pnm = await type("Potential New Member", 1);
  const active = await type("Active", 2);
  const alumni = await type("Alumni", 3, active.id);
  const associate = await type("Associate", 4, alumni.id);

  const withType = async (typeId: string, termId = term.id) => {
    const m = await member();
    await insert(s.memberAccountTypes, {
      memberId: m.id,
      termId,
      accountTypeId: typeId,
    });
    return m as { id: string; lastName: string };
  };

  await insert(s.featureSwitches, { name: "requirements", state: "everyone" });
  const actions = await load("@root/server/actions/requirements.ts");
  const reads = await load("@root/server/requirements.ts");
  const setter = await grantedOnly("set-requirements");
  const actor = { memberId: setter.id };
  const made = await actions.createRequirement(db, actor, {
    name: "Service",
    kind: "hours",
  });
  const req = made.data.id as string;
  const set = (targets: Record<string, string | null>, id = req) =>
    actions.setRequirementTargets(db, actor, {
      id,
      targets: Object.entries(targets).map(([accountTypeId, amount]) => ({
        accountTypeId,
        amount,
      })),
    });
  const owes = async (memberId: string, termId = term.id) =>
    reads.effectiveTarget(db, req, termId, memberId);

  return {
    ...t,
    s,
    fall,
    term,
    pnm,
    active,
    alumni,
    associate,
    actions,
    reads,
    actor,
    setter,
    grantedOnly,
    member,
    withType,
    insert,
    req,
    set,
    owes,
  };
}

describe("Required amounts by account type", () => {
  it("Confirm setting 10 hours for Potential New Members and 15 for Actives makes members of each owe that this term", async () => {
    const w = await world();
    const r = await w.set({ [w.pnm.id]: "10", [w.active.id]: "15h" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const newMember = await w.withType(w.pnm.id);
    const activeMember = await w.withType(w.active.id);
    expect(await w.owes(newMember.id)).toEqual({
      amount: 600,
      source: "account-type",
    });
    expect(await w.owes(activeMember.id)).toEqual({
      amount: 900,
      source: "account-type",
    });
  });

  it("Confirm a type that builds on another takes its amount unless it has its own, all the way up the chain", async () => {
    const w = await world();
    await w.set({ [w.active.id]: "15" });
    const alum = await w.withType(w.alumni.id);
    const assoc = await w.withType(w.associate.id);
    expect(await w.owes(alum.id)).toEqual({ amount: 900, source: "inherited" });
    expect(await w.owes(assoc.id)).toEqual({
      amount: 900,
      source: "inherited",
    });

    await w.set({ [w.active.id]: "15", [w.alumni.id]: "4h 30m" });
    expect(await w.owes(alum.id)).toEqual({
      amount: 270,
      source: "account-type",
    });
    // Associate builds on Alumni, so it follows Alumni's own amount now.
    expect(await w.owes(assoc.id)).toEqual({
      amount: 270,
      source: "inherited",
    });

    expect(await w.reads.listTargets(w.db, w.req, w.term.id)).toEqual([
      {
        accountTypeId: w.pnm.id,
        own: null,
        amount: null,
        fromAccountTypeId: null,
      },
      {
        accountTypeId: w.active.id,
        own: 900,
        amount: 900,
        fromAccountTypeId: null,
      },
      {
        accountTypeId: w.alumni.id,
        own: 270,
        amount: 270,
        fromAccountTypeId: null,
      },
      {
        accountTypeId: w.associate.id,
        own: null,
        amount: 270,
        fromAccountTypeId: w.alumni.id,
      },
    ]);
  });

  it("Confirm a type with no amount and nothing to build on doesn't owe the requirement", async () => {
    const w = await world();
    await w.set({ [w.active.id]: "15" });
    const newMember = await w.withType(w.pnm.id);
    const nobody = await w.member();
    expect(await w.owes(newMember.id)).toEqual({
      amount: null,
      source: "none",
    });
    expect(await w.owes(nobody.id)).toEqual({ amount: null, source: "none" });
  });

  it("Confirm what is owed follows the member's account type in that term, and amounts are saved for the current term only", async () => {
    const w = await world();
    await w.set({ [w.pnm.id]: "10", [w.active.id]: "15" });
    const m = await w.withType(w.pnm.id, w.fall.id);
    await w.insert(w.s.memberAccountTypes, {
      memberId: m.id,
      termId: w.term.id,
      accountTypeId: w.active.id,
    });
    expect((await w.owes(m.id)).amount).toBe(900);
    expect((await w.owes(m.id, w.fall.id)).amount).toBeNull();
  });

  it("Confirm counts and percentages take whole numbers, and bad hours are refused with the form's message and save nothing", async () => {
    const w = await world();
    await w.set({ [w.active.id]: "15" });
    const bad = await w.set({ [w.active.id]: "1:75" });
    expect(bad.error).toBe("invalid-input");
    expect(bad.fieldErrors.targets).toEqual([
      "Enter a length of time for Active, like 1:30 or 1h 30m.",
    ]);
    const rows = await w.reads.listTargets(w.db, w.req, w.term.id);
    expect(
      rows.find(
        (r: { accountTypeId: string }) => r.accountTypeId === w.active.id,
      ).own,
    ).toBe(900);

    const count = await w.actions.createRequirement(w.db, w.actor, {
      name: "Interviews",
      kind: "count",
    });
    expect((await w.set({ [w.active.id]: "6" }, count.data.id)).ok).toBe(true);
    const m = await w.withType(w.active.id);
    expect(
      (await w.reads.effectiveTarget(w.db, count.data.id, w.term.id, m.id))
        .amount,
    ).toBe(6);
    const frac = await w.set({ [w.active.id]: "2.5" }, count.data.id);
    expect(frac.fieldErrors.targets).toEqual(["Enter a whole number, like 6."]);

    const pct = await w.actions.createRequirement(w.db, w.actor, {
      name: "Meetings",
      kind: "percentage",
    });
    expect((await w.set({ [w.active.id]: "75" }, pct.data.id)).ok).toBe(true);
    for (const amount of ["-1", "101"]) {
      const r = await w.set({ [w.active.id]: amount }, pct.data.id);
      expect(r.fieldErrors.targets, amount).toEqual([
        "Enter a percentage from 0 to 100.",
      ]);
    }
  });

  it("Confirm only someone with 'set requirements' can set amounts", async () => {
    const w = await world();
    const nobody = await w.grantedOnly("manage-the-roster");
    const r = await w.actions.setRequirementTargets(
      w.db,
      { memberId: nobody.id },
      { id: w.req, targets: [{ accountTypeId: w.active.id, amount: "15" }] },
    );
    expect(r).toEqual({ ok: false, error: "forbidden" });
    const rows = await w.reads.listTargets(w.db, w.req, w.term.id);
    expect(rows.every((x: { own: number | null }) => x.own === null)).toBe(
      true,
    );
  });
});

describe("Who a change to required amounts affects", () => {
  it("Confirm the change reports how many members it affects and who, before anything is saved", async () => {
    const w = await world();
    await w.set({ [w.pnm.id]: "10", [w.active.id]: "15" });
    const actives = [
      await w.withType(w.active.id),
      await w.withType(w.active.id),
    ];
    await w.withType(w.pnm.id);
    await w.withType(w.alumni.id); // builds on Active

    const r = await w.actions.describeTargetChange(w.db, w.actor, {
      id: w.req,
      targets: [
        { accountTypeId: w.pnm.id, amount: "10" },
        { accountTypeId: w.active.id, amount: "18" },
      ],
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    // Two Actives, plus the Alumni member who follows Active.
    expect(r.data.members).toBe(3);
    expect(r.data.changes).toHaveLength(1);
    const [row] = r.data.changes;
    expect(row).toEqual(
      expect.objectContaining({
        accountTypeId: w.active.id,
        name: "Active",
        from: 900,
        to: 1080,
      }),
    );
    expect(row.members.map((m: { id: string }) => m.id).sort()).toEqual(
      actives.map((m) => m.id).sort(),
    );
    for (const m of row.members) expect(m.name).toContain("Person");

    // Describing saves nothing.
    expect((await w.owes(actives[0]!.id)).amount).toBe(900);
  });

  it("Confirm adjusted members whose account type's amount changes are left out of the change and counted as keeping their own amount", async () => {
    const w = await world();
    await w.set({ [w.pnm.id]: "10", [w.active.id]: "15" });
    const plain = await w.withType(w.active.id);
    const adjusted = [
      await w.withType(w.active.id),
      await w.withType(w.alumni.id), // builds on Active
    ];
    // Adjusted, but nothing changes for their type.
    const elsewhere = await w.withType(w.pnm.id);
    const change = async () => {
      const r = await w.actions.describeTargetChange(w.db, w.actor, {
        id: w.req,
        targets: [
          { accountTypeId: w.pnm.id, amount: "10" },
          { accountTypeId: w.active.id, amount: "18" },
        ],
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return r.data;
    };
    const adjust = async (memberId: string) => {
      const r = await w.actions.setOverride(w.db, w.actor, {
        requirementId: w.req,
        memberId,
        amount: "8",
        reason: "Studying abroad",
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    };

    expect(await change()).not.toHaveProperty("keepOwn");
    await adjust(elsewhere.id);
    expect(await change()).not.toHaveProperty("keepOwn");

    await adjust(adjusted[0]!.id);
    expect((await change()).keepOwn).toBe(1);
    await adjust(adjusted[1]!.id);
    const r = await change();
    expect(r.keepOwn).toBe(2);
    expect(r.members).toBe(1);
    expect(r.changes[0].members.map((m: { id: string }) => m.id)).toEqual([
      plain.id,
    ]);
    expect(r.changes[0].following).toEqual([]);
  });

  it("Confirm a save that changes nobody's amount affects nobody, and a first amount counts as a change", async () => {
    const w = await world();
    await w.withType(w.pnm.id);
    const same = await w.actions.describeTargetChange(w.db, w.actor, {
      id: w.req,
      targets: [],
    });
    expect(same).toEqual({ ok: true, data: { members: 0, changes: [] } });
    const first = await w.actions.describeTargetChange(w.db, w.actor, {
      id: w.req,
      targets: [{ accountTypeId: w.pnm.id, amount: "10" }],
    });
    expect(first.data.members).toBe(1);
    expect(first.data.changes[0]).toEqual(
      expect.objectContaining({ from: null, to: 600 }),
    );
  });

  it("Confirm someone without 'set requirements' can't see who a change affects", async () => {
    const w = await world();
    const nobody = await w.grantedOnly("manage-the-roster");
    const r = await w.actions.describeTargetChange(
      w.db,
      { memberId: nobody.id },
      { id: w.req, targets: [] },
    );
    expect(r).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("Groups and positions", () => {
  it("Confirm groups and positions add no requirements: amounts come only from account types", async () => {
    const w = await world();
    await w.set({ [w.active.id]: "15" });
    const m = await w.withType(w.active.id);
    const group = await w.insert(w.s.groups, { name: "Fundraising committee" });
    const position = await w.insert(w.s.positions, {
      groupId: group.id,
      name: "Chair",
    });
    await w.insert(w.s.positionHolders, {
      positionId: position.id,
      memberId: m.id,
      termId: w.term.id,
    });
    // A group or a position can't be given an amount.
    for (const id of [group.id, position.id]) {
      const r = await w.actions.setRequirementTargets(w.db, w.actor, {
        id: w.req,
        targets: [
          { accountTypeId: w.active.id, amount: "15" },
          { accountTypeId: id, amount: "40" },
        ],
      });
      expect(r.error).toBe("invalid-input");
    }
    // Holding a position changes nothing about what is owed, and a member in
    // no account type this term owes nothing, whatever they hold.
    expect(await w.owes(m.id)).toEqual({ amount: 900, source: "account-type" });
    const holder = await w.member();
    await w.insert(w.s.positionHolders, {
      positionId: position.id,
      memberId: holder.id,
      termId: w.term.id,
    });
    expect(await w.owes(holder.id)).toEqual({ amount: null, source: "none" });
    expect(await w.reads.listTargets(w.db, w.req, w.term.id)).toHaveLength(4);
  });
});

describe("Adjusting one member", () => {
  const REASON = "Studying abroad until April";
  const override = (
    w: Awaited<ReturnType<typeof world>>,
    memberId: string,
    amount: string,
    reason = REASON,
  ) =>
    w.actions.setOverride(w.db, w.actor, {
      requirementId: w.req,
      memberId,
      amount,
      reason,
    });

  it("Confirm a member with an override owes the override's amount, and it records who set it and why", async () => {
    const w = await world();
    await w.set({ [w.active.id]: "15" });
    const m = await w.withType(w.active.id);
    const other = await w.withType(w.active.id);
    const r = await override(w, m.id, "1h 30m");
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.owes(m.id)).toEqual({ amount: 90, source: "override" });
    // Nobody else is touched.
    expect(await w.owes(other.id)).toEqual({
      amount: 900,
      source: "account-type",
    });
    const kept = await w.reads.getOverride(
      w.db,
      w.actor,
      w.req,
      w.term.id,
      m.id,
    );
    expect(kept).toEqual(
      expect.objectContaining({
        amount: 90,
        reason: REASON,
        setBy: w.setter.id,
      }),
    );
    expect(kept.setAt).toBeTruthy();
  });

  it("Confirm a member with no account type can be given an override, and a second one replaces the first", async () => {
    const w = await world();
    const m = await w.member();
    expect((await override(w, m.id, "8")).ok).toBe(true);
    expect((await override(w, m.id, "6")).ok).toBe(true);
    expect(await w.owes(m.id)).toEqual({ amount: 360, source: "override" });
  });

  it("Confirm an override needs a reason and a readable amount, and saves nothing otherwise", async () => {
    const w = await world();
    const m = await w.withType(w.active.id);
    const noReason = await override(w, m.id, "8", "   ");
    expect(noReason.error).toBe("invalid-input");
    expect(noReason.fieldErrors.reason).toBeTruthy();
    const badAmount = await override(w, m.id, "1:75");
    expect(badAmount.error).toBe("invalid-input");
    expect(badAmount.fieldErrors.amount).toEqual([
      "Enter a length of time, like 1:30 or 1h 30m.",
    ]);
    expect(
      await w.reads.getOverride(w.db, w.actor, w.req, w.term.id, m.id),
    ).toBeNull();
  });

  it("Confirm removing an override puts the member back on their account type's amount", async () => {
    const w = await world();
    await w.set({ [w.active.id]: "15" });
    const m = await w.withType(w.active.id);
    await override(w, m.id, "8");
    const r = await w.actions.removeOverride(w.db, w.actor, {
      requirementId: w.req,
      memberId: m.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.owes(m.id)).toEqual({ amount: 900, source: "account-type" });
    expect(
      await w.reads.getOverride(w.db, w.actor, w.req, w.term.id, m.id),
    ).toBeNull();
  });

  it("Confirm only someone with 'set requirements' can set or remove an override", async () => {
    const w = await world();
    const m = await w.withType(w.active.id);
    const nobody = await w.grantedOnly("manage-the-roster");
    const who = { memberId: nobody.id };
    expect(
      await w.actions.setOverride(w.db, who, {
        requirementId: w.req,
        memberId: m.id,
        amount: "8",
        reason: REASON,
      }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(
      await w.actions.removeOverride(w.db, who, {
        requirementId: w.req,
        memberId: m.id,
      }),
    ).toEqual({ ok: false, error: "forbidden" });
  });

  it("Confirm the reason goes only to officers who can set requirements: the member and everyone else get the amount and nothing more", async () => {
    const w = await world();
    await w.set({ [w.active.id]: "15" });
    const m = await w.withType(w.active.id);
    const other = await w.withType(w.active.id);
    await override(w, m.id, "8");
    const asOfficer = await w.reads.getOverride(
      w.db,
      w.actor,
      w.req,
      w.term.id,
      m.id,
    );
    expect(JSON.stringify(asOfficer)).toContain(REASON);
    for (const viewer of [{ memberId: m.id }, { memberId: other.id }]) {
      const seen = await w.reads.getOverride(
        w.db,
        viewer,
        w.req,
        w.term.id,
        m.id,
      );
      expect(seen).toEqual({ amount: 480 });
      expect(JSON.stringify(seen)).not.toContain(REASON);
    }
    // What a progress screen reads is flagged "override" with no reason in it.
    const owed = await w.owes(m.id);
    expect(owed).toEqual({ amount: 480, source: "override" });
    expect(JSON.stringify(owed)).not.toContain(REASON);
  });
});

describe("Required amounts and the requirements switch", () => {
  it("Confirm every new action answers not found while the requirements switch is off, and nothing is saved", async () => {
    const w = await world();
    await w.set({ [w.active.id]: "15" });
    const m = await w.withType(w.active.id);
    await w.db.update(w.s.featureSwitches).set({ state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.insert(w.s.admins, { memberId: admin.id });
    const who = { memberId: admin.id };
    const a = w.actions;
    for (const r of [
      await a.setRequirementTargets(w.db, who, {
        id: w.req,
        targets: [{ accountTypeId: w.active.id, amount: "20" }],
      }),
      await a.describeTargetChange(w.db, who, { id: w.req, targets: [] }),
      await a.setOverride(w.db, who, {
        requirementId: w.req,
        memberId: m.id,
        amount: "8",
        reason: "x",
      }),
      await a.removeOverride(w.db, who, {
        requirementId: w.req,
        memberId: m.id,
      }),
    ]) {
      expect(r.error).toBe("not-found");
    }
    expect((await w.owes(m.id)).amount).toBe(900);
  });
});

describe("How many more a change leaves behind", () => {
  type World = Awaited<ReturnType<typeof world>>;
  const credit = (w: World, memberId: string, amount: number) =>
    w.insert(w.s.credits, {
      requirementId: w.req,
      termId: w.term.id,
      memberId,
      amount,
      createdAt: new Date("2027-02-01T00:00:00Z"),
    });
  const describeChange = async (w: World, input: Record<string, unknown>) => {
    const r = await w.actions.describeTargetChange(w.db, w.actor, input);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data;
  };
  const active = (w: World, amount: string) => [
    { accountTypeId: w.active.id, amount },
  ];

  // About a fifth of the term has gone by, so 15h asks about 3h by now.
  it("Confirm raising an amount counts who becomes behind, lowering it counts who stops being, and nothing is saved", async () => {
    const w = await world();
    await w.set({ [w.active.id]: "15" });
    const slipping = await w.withType(w.active.id);
    const ahead = await w.withType(w.active.id);
    await w.withType(w.active.id); // nothing done: behind either way
    await credit(w, slipping.id, 180);
    await credit(w, ahead.id, 600);

    const up = await describeChange(w, {
      id: w.req,
      targets: active(w, "18"),
    });
    expect(up).toMatchObject({ members: 3, moreBehind: 1 });
    const same = await describeChange(w, {
      id: w.req,
      targets: active(w, "15h 5m"),
    });
    expect(same.members).toBe(3);
    expect(same.moreBehind ?? 0).toBe(0);
    expect((await w.owes(slipping.id)).amount).toBe(900);

    await w.set({ [w.active.id]: "18" });
    const down = await describeChange(w, {
      id: w.req,
      targets: active(w, "15"),
    });
    expect(down.moreBehind).toBe(-1);
  });

  it("Confirm someone who would no longer be able to meet a percentage counts as behind", async () => {
    const w = await world();
    const made = await w.actions.createRequirement(w.db, w.actor, {
      name: "Meetings",
      kind: "percentage",
    });
    const id = made.data.id as string;
    await w.set({ [w.active.id]: "25" }, id);
    const m = await w.withType(w.active.id);
    // One meeting attended, one missed and two still to come: fine on 25%, and
    // 100% can't be reached.
    for (const [day, closed] of [
      ["2027-01-25", true],
      ["2027-01-26", true],
      ["2027-04-01", false],
      ["2027-04-02", false],
    ] as const) {
      const startsAt = new Date(`${day}T18:00:00Z`);
      const at = closed ? startsAt : null;
      const e = await w.insert(w.s.events, {
        title: "Meeting",
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        closedAt: at,
        closeApprovedAt: at,
      });
      await w.db.insert(w.s.eventCredits).values({
        eventId: e.id,
        kind: "attending",
        position: 0,
        requirementId: id,
        amount: 1,
      });
      if (day === "2027-01-25") {
        await w.db
          .insert(w.s.eventAttendanceDecisions)
          .values({ eventId: e.id, memberId: m.id, decision: "approved" });
      }
    }
    const r = await describeChange(w, { id, targets: active(w, "100") });
    expect(r.moreBehind).toBe(1);
  });

  it("Confirm a new required percentage counts who would be under it over the meetings held so far", async () => {
    const w = await world();
    const made = await w.actions.createRequirement(w.db, w.actor, {
      name: "Meetings",
      kind: "percentage",
    });
    const id = made.data.id as string;
    await w.set({ [w.active.id]: "75" }, id);
    const m = await w.withType(w.active.id);
    // 3 of the 4 held attended, which is 75%, and 8 still to come.
    for (let i = 0; i < 12; i++) {
      const closed = i < 4;
      const startsAt = new Date(
        closed
          ? `2027-01-${25 + i}T18:00:00Z`
          : `2027-04-${String(i).padStart(2, "0")}T18:00:00Z`,
      );
      const at = closed ? startsAt : null;
      const e = await w.insert(w.s.events, {
        title: "Meeting",
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        closedAt: at,
        closeApprovedAt: at,
      });
      await w.db.insert(w.s.eventCredits).values({
        eventId: e.id,
        kind: "attending",
        position: 0,
        requirementId: id,
        amount: 1,
      });
      if (i < 3) {
        await w.db
          .insert(w.s.eventAttendanceDecisions)
          .values({ eventId: e.id, memberId: m.id, decision: "approved" });
      }
    }
    const moreBehind = async (amount: string) =>
      (await describeChange(w, { id, targets: active(w, amount) })).moreBehind;

    expect(await moreBehind("80")).toBe(1);
    expect(await moreBehind("70")).toBe(0);

    await w.set({ [w.active.id]: "80" }, id);
    expect(await moreBehind("75")).toBe(-1);
  });

  it("Confirm a new cap reports the old and new cap, whose counted credit changes and who becomes behind, and saves nothing", async () => {
    const w = await world();
    await w.set({ [w.active.id]: "15" });
    const { eq } = await import("drizzle-orm");
    const where = eq(w.s.requirements.id, w.req);
    await w.db.update(w.s.requirements).set({ outsideCap: 300 }).where(where);
    const over = await w.withType(w.active.id);
    const under = await w.withType(w.active.id);
    await credit(w, over.id, 300);
    await credit(w, under.id, 60);
    const input = (cap: string) => ({
      id: w.req,
      targets: active(w, "15"),
      cap,
      blockHandCredit: false,
    });

    const r = await describeChange(w, input("2h"));
    expect(r.cap).toEqual({ from: 300, to: 120, members: 1 });
    expect(r.moreBehind).toBe(1);
    expect(await describeChange(w, input("5h"))).toEqual({
      members: 0,
      changes: [],
    });
    const [kept] = await w.db.select().from(w.s.requirements).where(where);
    expect(kept.outsideCap).toBe(300);
  });
});
