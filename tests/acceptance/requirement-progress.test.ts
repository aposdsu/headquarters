// The officer's progress table for one requirement, server code: everyone who
// owes the requirement in a term with their progress, target and whether they
// are behind, worked out for the whole requirement at once. The screen is in
// requirement-progress.spec.ts. Vitest + PGlite.
//
// The interface these tests build to (written before any code):
//   server/progress.ts
//     requirementProgress(db, { requirementId, termId }) -> RequirementProgressRow[]
//         One row per member who owes the requirement that term (an account
//         type's amount, or an adjustment for them), plus any member with
//         credit on it who owes nothing (a counter row). Each row is
//         { memberId, ...the fields memberProgress gives for that member on
//         that requirement: target, adjusted, term, year, allTime,
//         neededByNow, status }, with the same pace rule. A member who owes
//         nothing and has no credit has no row. A removed member has none.
//         It reads the whole requirement with a fixed number of queries,
//         whatever the number of members (effectiveTargets with no member ids
//         and one read of the credits), never one set per member.
//   server/actions/progress.ts   (feature switch "requirements")
//     viewRequirementProgress(db, actor, { requirementId, termId? }) -> the
//         same rows in data, for the current term when termId is left out.
//         Needs "set-requirements" or "add-credit-by-hand" (the officers who
//         open a requirement's page); otherwise "forbidden", with nothing of
//         the requirement in the answer. Switch off: "not-found".
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; client: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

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

// Halfway through a 20-day term (September 1 to 20), in the chapter's default
// time zone (UTC): 10 of 20 days have gone by.
const HALFWAY = new Date("2027-09-11T00:00:00Z");
const H = 60;

async function world(over: { switchState?: string } = {}) {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(HALFWAY);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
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
    endsOn: "2027-09-20",
    isCurrent: true,
  });
  const active = await insert(s.accountTypes, {
    name: "Active",
    pluralName: "Actives",
    sortOrder: 1,
  });
  let n = 0;
  const member = async (typeId: string | null = active.id) => {
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
    if (typeId) {
      await insert(s.memberAccountTypes, {
        memberId: m.id,
        termId: term.id,
        accountTypeId: typeId,
      });
    }
    return m;
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member(null);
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
  if (over.switchState !== "missing") {
    await insert(s.featureSwitches, {
      name: "requirements",
      state: over.switchState ?? "everyone",
    });
  }
  const progress = await load("@root/server/progress.ts");
  const progressActions = await load("@root/server/actions/progress.ts");

  const requirement = async (
    over: Record<string, unknown> = {},
    target?: number,
  ) => {
    const r = await insert(s.requirements, {
      name: "Service",
      color: "blue",
      kind: "hours",
      ...over,
    });
    await db
      .insert(s.requirementTerms)
      .values({ requirementId: r.id, termId: term.id });
    if (target !== undefined) {
      await insert(s.requirementTargets, {
        requirementId: r.id,
        termId: term.id,
        accountTypeId: active.id,
        amount: target,
      });
    }
    return r;
  };
  const credit = (requirementId: string, memberId: string, amount: number) =>
    insert(s.credits, {
      requirementId,
      termId: term.id,
      memberId,
      amount,
      createdAt: new Date("2027-08-01T00:00:00Z"),
    });
  const read = async (requirementId: string) =>
    (await progress.requirementProgress(db, {
      requirementId,
      termId: term.id,
    })) as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any

  return {
    ...t,
    s,
    insert,
    term,
    active,
    member,
    grantedOnly,
    requirement,
    credit,
    read,
    progress,
    progressActions,
  };
}

describe("Progress of everyone on one requirement", () => {
  it("Confirm every member who owes the requirement has a row with progress, target and the behind mark, and nobody else does", async () => {
    const w = await world();
    const service = await w.requirement({}, 20 * H);
    const behind = await w.member();
    const fine = await w.member();
    const done = await w.member();
    const nothing = await w.member();
    await w.credit(service.id, behind.id, 9 * H);
    await w.credit(service.id, fine.id, 10 * H);
    await w.credit(service.id, done.id, 20 * H);
    // Owes nothing and has no credit: not in the table.
    const alumnus = await w.member(null);
    // An adjustment makes a member owe it even with no account type.
    const adjusted = await w.member(null);
    await w.insert(w.s.requirementOverrides, {
      requirementId: service.id,
      termId: w.term.id,
      memberId: adjusted.id,
      amount: 10 * H,
      reason: "Hardship: family emergency",
    });
    await w.credit(service.id, adjusted.id, 5 * H);

    const rows = await w.read(service.id);
    const by = (id: string) => rows.find((r) => r.memberId === id);
    expect(rows.map((r) => r.memberId).sort()).toEqual(
      [behind, fine, done, nothing, adjusted].map((m) => m.id).sort(),
    );
    expect(by(alumnus.id)).toBeUndefined();
    expect(by(behind.id)).toEqual(
      expect.objectContaining({
        target: 20 * H,
        term: 9 * H,
        neededByNow: 10 * H,
        status: "behind",
        adjusted: false,
      }),
    );
    expect(by(fine.id).status).toBe("on-pace");
    expect(by(done.id).status).toBe("met");
    expect(by(nothing.id)).toEqual(
      expect.objectContaining({ term: 0, status: "behind" }),
    );
    expect(by(adjusted.id)).toEqual(
      expect.objectContaining({
        target: 10 * H,
        adjusted: true,
        status: "on-pace",
      }),
    );
    expect(JSON.stringify(rows)).not.toMatch(/Hardship/);
  });

  it("Confirm each row matches what the member's own progress says about the requirement", async () => {
    const w = await world();
    const service = await w.requirement({ outsideCap: 5 * H }, 20 * H);
    const a = await w.member();
    const b = await w.member();
    await w.credit(service.id, a.id, 8 * H); // over the 5h cap: counts 5h
    await w.credit(service.id, b.id, 12 * H);
    const rows = await w.read(service.id);
    for (const m of [a, b]) {
      const own = (
        await w.progress.memberProgress(w.db, {
          memberId: m.id,
          termId: w.term.id,
        })
      ).find((r: any) => r.requirementId === service.id); // eslint-disable-line @typescript-eslint/no-explicit-any
      const row = rows.find((r) => r.memberId === m.id);
      expect(row).toEqual(
        expect.objectContaining({
          target: own.target,
          adjusted: own.adjusted,
          term: own.term,
          year: own.year,
          allTime: own.allTime,
          neededByNow: own.neededByNow,
          status: own.status,
        }),
      );
    }
    expect(rows.find((r) => r.memberId === a.id).term).toBe(5 * H);
  });

  it("Confirm a requirement with no target lists only the members with credit on it, as counters", async () => {
    const w = await world();
    const visits = await w.requirement({ name: "Visits", kind: "counter" });
    const has = await w.member();
    await w.member();
    await w.credit(visits.id, has.id, 4);
    const rows = await w.read(visits.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        memberId: has.id,
        target: null,
        term: 4,
        status: "counter",
      }),
    );
  });
});

describe("One read for the whole requirement", () => {
  it("Confirm progress for 150 members takes no more queries than for 5", async () => {
    const w = await world();
    const service = await w.requirement({}, 20 * H);
    const people = [];
    for (let i = 0; i < 5; i++) people.push(await w.member());
    for (const m of people) await w.credit(service.id, m.id, 3 * H);

    // Count every statement that reaches the database.
    let queries = 0;
    for (const name of ["query", "exec"]) {
      const original = w.client[name].bind(w.client);
      w.client[name] = (...args: unknown[]) => {
        queries++;
        return original(...args);
      };
    }
    const count = async () => {
      queries = 0;
      const rows = await w.read(service.id);
      return { queries, rows: rows.length };
    };

    const small = await count();
    expect(small.rows).toBe(5);
    expect(small.queries, "the counter sees the database").toBeGreaterThan(0);

    const bulk = await w.insert(
      w.s.members,
      Array.from({ length: 145 }, (_, i) => ({
        firstName: "Bulk",
        lastName: `Member${i}`,
        email: `bulk${i}@example.test`,
      })),
    );
    void bulk;
    const ids = (
      await w.db.select({ id: w.s.members.id }).from(w.s.members)
    ).map((m: { id: string }) => m.id);
    const have = new Set(people.map((m) => m.id));
    const rest = ids.filter((id: string) => !have.has(id));
    await w.db.insert(w.s.memberAccountTypes).values(
      rest.map((memberId: string) => ({
        memberId,
        termId: w.term.id,
        accountTypeId: w.active.id,
      })),
    );
    await w.db.insert(w.s.credits).values(
      rest.map((memberId: string) => ({
        requirementId: service.id,
        termId: w.term.id,
        memberId,
        amount: 2 * H,
        createdAt: new Date("2027-08-01T00:00:00Z"),
      })),
    );

    const big = await count();
    expect(big.rows).toBe(150);
    expect(big.queries).toBe(small.queries);
  });
});

describe("Who may read a requirement's progress", () => {
  it("Confirm only someone who can set requirements or add credit by hand gets the table, and everyone else is refused with nothing of it", async () => {
    const w = await world();
    const service = await w.requirement({ name: "Secret service" }, 20 * H);
    const target = await w.member();
    await w.credit(service.id, target.id, 4 * H);
    const view = (actorId: string) =>
      w.progressActions.viewRequirementProgress(
        w.db,
        { memberId: actorId },
        { requirementId: service.id },
      );

    for (const permission of ["set-requirements", "add-credit-by-hand"]) {
      const officer = await w.grantedOnly(permission);
      const ok = await view(officer.id);
      expect(ok.ok, `${permission}: ${JSON.stringify(ok)}`).toBe(true);
      expect(
        ok.data.find((r: any) => r.memberId === target.id).term, // eslint-disable-line @typescript-eslint/no-explicit-any
      ).toBe(4 * H);
    }

    const peer = await w.member();
    const unrelated = await w.grantedOnly("create-tasks");
    for (const who of [peer, target, unrelated]) {
      const refused = await view(who.id);
      expect(refused.ok).toBeFalsy();
      expect(refused.error).toBe("forbidden");
      expect(JSON.stringify(refused)).not.toContain("Secret service");
    }
  });

  it("Confirm the table is not found while the requirements feature is off", async () => {
    const w = await world({ switchState: "off" });
    const service = await w.requirement({}, 20 * H);
    const officer = await w.grantedOnly("set-requirements");
    const r = await w.progressActions.viewRequirementProgress(
      w.db,
      { memberId: officer.id },
      { requirementId: service.id },
    );
    expect(r.ok).toBeFalsy();
    expect(r.error).toBe("not-found");
  });
});

describe("Hours waiting to be counted", () => {
  it("Confirm each row carries what's waiting, the same figure the member's own progress gives, and never what's only signed up for", async () => {
    const w = await world();
    const service = await w.requirement({}, 20 * H);
    const m = await w.member();
    // One event over and not closed, and one still to come.
    for (const [day, amount] of [
      ["2027-09-09", 3 * H],
      ["2027-09-15", 2 * H],
    ] as const) {
      const startsAt = new Date(`${day}T14:00:00Z`);
      const e = await w.insert(w.s.events, {
        title: "Cleanup",
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
      });
      await w.db.insert(w.s.eventCredits).values({
        eventId: e.id,
        kind: "attending",
        position: 0,
        requirementId: service.id,
        amount,
      });
      await w.db
        .insert(w.s.eventSignUps)
        .values({ eventId: e.id, memberId: m.id });
    }
    const idle = await w.member();
    const rows = await w.read(service.id);
    const [own] = await w.progress.memberProgress(w.db, {
      memberId: m.id,
      termId: w.term.id,
    });
    expect(own.waiting).toBe(3 * H);
    expect(rows.find((r) => r.memberId === m.id).waiting).toBe(own.waiting);
    expect(rows.find((r) => r.memberId === idle.id).waiting).toBe(0);
  });
});
