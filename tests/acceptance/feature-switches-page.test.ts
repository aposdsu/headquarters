/* eslint-disable @typescript-eslint/no-explicit-any */
// The server side of the Feature switches page. Vitest + PGlite. The pages are
// in feature-switches-page.alone.spec.ts (Playwright).
//
// The interface these tests build to, in server/actions/feature-switches.ts:
//
//   saveSwitch(db, { memberId }, input)   for an admin the system admin gave
//       "Change feature switches"; anyone else is refused.
//   saveSwitchAsSystemAdmin(db, input)    the same change for the system admin
//       login (defineSystemAction).
//     input: { name, state: "off" | "some" | "everyone", groupIds?,
//              positionIds?, accountTypeIds?, memberIds? }
//     "some" with nobody chosen is { ok: false, error: "invalid-input" }.
//     One audit entry: action "feature-switches.change", recordType
//     "feature-switch", recordId the switch's name.
//   allowSwitchChangesAsSystemAdmin(db, { memberId }) and
//   removeSwitchChangesAsSystemAdmin(db, { memberId })
//       give and take "Change feature switches" (a row in system_grants). Only
//       an admin can be given it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const PINNED = "2027-02-10T20:00:00Z";
const FEATURE = "calendar-reading";
const NOBODY = "Choose at least one person, group, position or account type.";

const open: { close: () => Promise<void> }[] = [];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ["VERCEL_ENV", "APP_SWITCHES"]) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(async () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  (await load("@root/server/clock.ts")).unpinClock();
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  while (open.length) await open.pop()!.close();
});

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(new Date(PINNED));
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  let n = 0;
  const member = async () => {
    n++;
    return insert(s.members, {
      firstName: "Pat",
      lastName: `Rivera${n}`,
      email: `person${n}@example.test`,
    });
  };
  const admin = async () => {
    const m = await member();
    await db.insert(s.admins).values({ memberId: m.id });
    return m;
  };
  const holder = async (groupId: string, name: string) => {
    const position = await insert(s.positions, { groupId, name });
    const m = await member();
    await db.insert(s.positionHolders).values({
      positionId: position.id,
      memberId: m.id,
      termId: term.id,
    });
    return { ...m, positionId: position.id };
  };

  const actions = await load("@root/server/actions/feature-switches.ts");
  const check = await load("@root/server/features/check.ts");
  const permissions = await load("@root/server/permissions/check.ts");
  const sees = async (memberId: string) =>
    check.isOn(
      db,
      FEATURE,
      await permissions.loadAccess(db, memberId),
    ) as Promise<boolean>;
  const stored = async () =>
    JSON.stringify([
      await db.select().from(s.featureSwitches),
      await db.select().from(s.featureSwitchAudience),
      await db.select().from(s.auditLog),
    ]);
  const audits = async () =>
    ((await db.select().from(s.auditLog)) as any[]).filter(
      (a) => a.action === "feature-switches.change",
    );

  return {
    db,
    s,
    clock,
    insert,
    member,
    admin,
    holder,
    actions,
    sees,
    stored,
    audits,
  };
}

describe("saving a switch", () => {
  it("Confirm the Testers and whoever holds VP Service see a feature within a minute of saving Some people", async () => {
    const w = await world();
    const service = await w.insert(w.s.groups, { name: "Service" });
    const vp = await w.holder(service.id, "VP Service");
    const tester = await w.holder(w.s.TESTERS_GROUP_ID, "Tester");
    const other = await w.member();
    await w.insert(w.s.featureSwitches, { name: FEATURE, state: "off" });
    expect(await w.sees(vp.id)).toBe(false);

    const result = await w.actions.saveSwitchAsSystemAdmin(w.db, {
      name: FEATURE,
      state: "some",
      groupIds: [w.s.TESTERS_GROUP_ID],
      positionIds: [vp.positionId],
    });
    expect(result).toMatchObject({ ok: true });
    w.clock.pinClock(new Date(Date.parse(PINNED) + 61_000));
    expect(await w.sees(vp.id)).toBe(true);
    expect(await w.sees(tester.id)).toBe(true);
    expect(await w.sees(other.id)).toBe(false);

    const audits = await w.audits();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorMemberId: null,
      recordType: "feature-switch",
      recordId: FEATURE,
    });
  });

  it("Confirm saving Some people with nobody chosen is refused on the server and changes nothing", async () => {
    const w = await world();
    await w.insert(w.s.featureSwitches, { name: FEATURE, state: "off" });
    const before = await w.stored();
    const result = await w.actions.saveSwitchAsSystemAdmin(w.db, {
      name: FEATURE,
      state: "some",
      groupIds: [],
      positionIds: [],
      accountTypeIds: [],
      memberIds: [],
    });
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(result.fieldErrors)).toContain(NOBODY);
    expect(await w.stored()).toBe(before);
  });

  it("Confirm a switch action refuses an admin and a member who weren't given it, and changes nothing", async () => {
    const w = await world();
    const admin = await w.admin();
    const plain = await w.member();
    const before = await w.stored();
    for (const who of [admin, plain]) {
      const result = await w.actions.saveSwitch(
        w.db,
        { memberId: who.id },
        { name: FEATURE, state: "everyone" },
      );
      expect(result.ok).toBe(false);
      expect(["forbidden", "not-found"]).toContain(result.error);
    }
    expect(
      (
        await w.actions.saveSwitch(w.db, null, {
          name: FEATURE,
          state: "everyone",
        })
      ).ok,
    ).toBe(false);
    expect(await w.stored()).toBe(before);
  });

  it("Confirm an admin given Change feature switches can change one until it or the admin role is taken away, and the audit log names them", async () => {
    const w = await world();
    const admins = await load("@root/server/actions/admins.ts");
    const admin = await w.admin();
    // Someone else stays an admin, so removing this one is allowed.
    await w.admin();
    const plain = await w.member();
    const change = (state: string) =>
      w.actions.saveSwitch(
        w.db,
        { memberId: admin.id },
        { name: FEATURE, state },
      );

    expect(
      (
        await w.actions.allowSwitchChangesAsSystemAdmin(w.db, {
          memberId: plain.id,
        })
      ).ok,
    ).toBe(false);
    expect(
      await w.actions.allowSwitchChangesAsSystemAdmin(w.db, {
        memberId: admin.id,
      }),
    ).toMatchObject({ ok: true });
    expect(await w.db.select().from(w.s.systemGrants)).toHaveLength(1);
    expect(await change("everyone")).toMatchObject({ ok: true });
    const audits = await w.audits();
    expect(audits).toHaveLength(1);
    expect(audits[0].actorMemberId).toBe(admin.id);

    expect(
      await w.actions.removeSwitchChangesAsSystemAdmin(w.db, {
        memberId: admin.id,
      }),
    ).toMatchObject({ ok: true });
    expect((await change("off")).ok).toBe(false);

    await w.actions.allowSwitchChangesAsSystemAdmin(w.db, {
      memberId: admin.id,
    });
    expect(
      await admins.removeAdminAsSystemAdmin(w.db, { memberId: admin.id }),
    ).toMatchObject({ ok: true });
    expect((await change("off")).ok).toBe(false);
    expect(await w.audits()).toHaveLength(1);
  });
});
