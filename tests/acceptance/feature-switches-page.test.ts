/* eslint-disable @typescript-eslint/no-explicit-any */
// The server side of the Feature switches page. Vitest + PGlite. The pages are
// in feature-switches-page.alone.spec.ts (Playwright).
//
// The interface these tests build to, in server/actions/feature-switches.ts:
//
//   saveSwitchesFor(db, who, input, by?)   saves several switches in one
//       transaction, all or none, for the system admin ("system-admin"), or an
//       admin the system admin gave "Change feature switches" ({ memberId });
//       anyone else is refused ("forbidden", or "not-signed-in" for null) and
//       nothing is read from the input.
//     input: { changes: Change[] } (1 to 100)
//     Change: { name, state: "off" | "some" | "everyone", groupIds?,
//               positionIds?, accountTypeIds?, memberIds?, terms? }, the same
//               shape saveSwitch takes today. "terms" is the answer to Start a
//               new term's question and is read only for that switch.
//     ok: { ok: true, data: { saved: { name, summary: string | null }[] } }
//     refused: { ok: false, error: "invalid-input", fieldErrors } where the
//       messages name the feature's label; when the terms question is stale,
//       fieldErrors.terms is set and `terms` is the latest list, as
//       saveSwitchFor answers today.
//     One audit entry per switch that really changed (action
//     "feature-switches.change", recordType "feature-switch", recordId the
//     switch's name). A switch saved the way it already is, including one with
//     no row saved as "off", writes no row and no entry.
//   A switch entry in server/features/entries/*.ts may carry
//       notReady: "<why>"   (FEATURES then has it too). The server refuses
//       "some" and "everyone" for it, naming its label, and still accepts
//       "off".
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
    await w.insert(w.s.featureSwitches, { name: FEATURE, state: "off" });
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

describe("saving several switches together", () => {
  // Outside production a switch with no row is already Everyone, so only
  // Off is a change for one that was never stored.
  const A = "calendar-reading";
  const B = "roster";
  const C = "audit-log";
  const everyone = (name: string) => ({ name, state: "everyone" });

  it("Confirm several switches saved together all change, and each has its own audit entry", async () => {
    process.env.VERCEL_ENV = "production";
    const w = await world();
    const member = await w.member();
    await w.insert(w.s.featureSwitches, { name: A, state: "off" });
    const result = await w.actions.saveSwitchesFor(w.db, "system-admin", {
      changes: [everyone(A), everyone(B), { name: C, state: "off" }],
    });
    expect(result).toMatchObject({ ok: true });
    const rows = (await w.db.select().from(w.s.featureSwitches)) as any[];
    const state = (n: string) => rows.find((r) => r.name === n)?.state;
    expect(state(A)).toBe("everyone");
    expect(state(B)).toBe("everyone");
    expect(state(C)).toBeUndefined();
    w.clock.pinClock(new Date(Date.parse(PINNED) + 61_000));
    expect(await w.sees(member.id)).toBe(true);

    const audits = await w.audits();
    // In production C was never stored, so it was already off.
    expect(audits.map((a: any) => a.recordId).sort()).toEqual([A, B].sort());
    for (const a of audits) {
      expect(a).toMatchObject({ recordType: "feature-switch" });
    }
  });

  it("Confirm when one can't be saved none change, nothing is written to the audit log, and the message names it", async () => {
    const w = await world();
    await w.insert(w.s.featureSwitches, { name: A, state: "off" });
    const before = await w.stored();
    const result = await w.actions.saveSwitchesFor(w.db, "system-admin", {
      changes: [
        everyone(A),
        { name: B, state: "some", groupIds: [] },
        everyone(C),
      ],
    });
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    const { FEATURES } = await load("@root/server/features/list.ts");
    const label = FEATURES.find((f: any) => f.name === B).label;
    expect(JSON.stringify(result.fieldErrors)).toContain(label);
    expect(await w.stored()).toBe(before);
  });

  it("Confirm a switch saved the way it already is adds no audit entry, and a never-stored one saved as its default adds none either", async () => {
    // In production a never-stored switch is Off.
    process.env.VERCEL_ENV = "production";
    const w = await world();
    await w.insert(w.s.featureSwitches, { name: A, state: "everyone" });
    const first = await w.actions.saveSwitchesFor(w.db, "system-admin", {
      changes: [everyone(A), { name: B, state: "off" }],
    });
    expect(first).toMatchObject({ ok: true });
    expect(await w.audits()).toHaveLength(0);

    const second = await w.actions.saveSwitchesFor(w.db, "system-admin", {
      changes: [everyone(A), { name: B, state: "off" }, everyone(C)],
    });
    expect(second).toMatchObject({ ok: true });
    const audits = await w.audits();
    expect(audits).toHaveLength(1);
    expect(audits[0].recordId).toBe(C);
  });

  it("Confirm outside production a never-stored switch saved as Everyone adds no row or audit entry, and saved as Off does", async () => {
    const w = await world();
    const first = await w.actions.saveSwitchesFor(w.db, "system-admin", {
      changes: [everyone(B)],
    });
    expect(first).toMatchObject({ ok: true });
    expect(await w.audits()).toHaveLength(0);
    expect(await w.db.select().from(w.s.featureSwitches)).toHaveLength(0);

    await w.actions.saveSwitchesFor(w.db, "system-admin", {
      changes: [{ name: B, state: "off" }],
    });
    const audits = await w.audits();
    expect(audits).toHaveLength(1);
    expect(audits[0].recordId).toBe(B);
  });

  it("Confirm saving Some people with the same people it already has adds no audit entry", async () => {
    const w = await world();
    const m = await w.member();
    const some = { name: A, state: "some", memberIds: [m.id] };
    await w.actions.saveSwitchesFor(w.db, "system-admin", { changes: [some] });
    expect(await w.audits()).toHaveLength(1);
    await w.actions.saveSwitchesFor(w.db, "system-admin", { changes: [some] });
    expect(await w.audits()).toHaveLength(1);
  });

  it("Confirm an admin given Change feature switches can save several, and an admin without it, a member and nobody can't, with nothing changed", async () => {
    const w = await world();
    const granted = await w.admin();
    const plain = await w.admin();
    const member = await w.member();
    await w.actions.allowSwitchChangesAsSystemAdmin(w.db, {
      memberId: granted.id,
    });
    await w.insert(w.s.featureSwitches, { name: A, state: "off" });
    await w.insert(w.s.featureSwitches, { name: B, state: "off" });
    const input = { changes: [everyone(A), everyone(B)] };
    const before = await w.stored();
    for (const who of [{ memberId: plain.id }, { memberId: member.id }]) {
      const result = await w.actions.saveSwitchesFor(w.db, who, input);
      expect(result).toMatchObject({ ok: false, error: "forbidden" });
    }
    expect(await w.actions.saveSwitchesFor(w.db, null, input)).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.stored()).toBe(before);

    expect(
      await w.actions.saveSwitchesFor(w.db, { memberId: granted.id }, input),
    ).toMatchObject({ ok: true });
    const audits = await w.audits();
    expect(audits).toHaveLength(2);
    for (const a of audits) expect(a.actorMemberId).toBe(granted.id);
  });

  it("Confirm a switch name outside the list, or an empty list of changes, is refused and changes nothing", async () => {
    const w = await world();
    const before = await w.stored();
    for (const changes of [[], [everyone(A), everyone("not-a-feature")]]) {
      const result = await w.actions.saveSwitchesFor(w.db, "system-admin", {
        changes,
      });
      expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    }
    expect(await w.stored()).toBe(before);
  });
});

describe("a feature that isn't ready", () => {
  async function notReadyFeature() {
    const { FEATURES } = await load("@root/server/features/list.ts");
    return FEATURES.find((f: any) => f.notReady) as
      { name: string; label: string; notReady: string } | undefined;
  }

  it("Confirm at least one switch is marked not ready in the code, with its reason", async () => {
    const feature = await notReadyFeature();
    expect(feature, "a switch with notReady set").toBeTruthy();
    expect(typeof feature!.notReady).toBe("string");
    expect(feature!.notReady.length).toBeGreaterThan(10);
  });

  it("Confirm Some people and Everyone are refused for it with its name in the message, the rest don't save, and Off is accepted", async () => {
    const w = await world();
    const feature = (await notReadyFeature())!;
    const m = await w.member();
    const before = await w.stored();
    for (const change of [
      { name: feature.name, state: "everyone" },
      { name: feature.name, state: "some", memberIds: [m.id] },
    ]) {
      const result = await w.actions.saveSwitchesFor(w.db, "system-admin", {
        changes: [{ name: "roster", state: "everyone" }, change],
      });
      expect(result).toMatchObject({ ok: false, error: "invalid-input" });
      expect(JSON.stringify(result.fieldErrors)).toContain(feature.label);
    }
    expect(await w.stored()).toBe(before);

    const off = await w.actions.saveSwitchesFor(w.db, "system-admin", {
      changes: [
        { name: "roster", state: "everyone" },
        { name: feature.name, state: "off" },
      ],
    });
    expect(off).toMatchObject({ ok: true });
  });

  it("Confirm the three descriptions that said HQ say the app", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    for (const name of [
      "notifications",
      "push-notifications",
      "google-calendars",
    ]) {
      const covers = FEATURES.find((f: any) => f.name === name).covers;
      expect(covers, name).not.toMatch(/\bHQ\b/);
      expect(covers, name).toMatch(/\bthe app\b/i);
    }
  });
});

describe("Start a new term saved with other switches", () => {
  it("Confirm its terms question is still answered when it is saved with others, and a stale answer saves none of them", async () => {
    const w = await world();
    await w.insert(w.s.terms, {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      endsOn: "2027-12-17",
    });
    for (const name of ["roster", "start-a-term"]) {
      await w.insert(w.s.featureSwitches, { name, state: "off" });
    }
    const before = await w.stored();
    const stale = await w.actions.saveSwitchesFor(w.db, "system-admin", {
      changes: [
        { name: "roster", state: "everyone" },
        {
          name: "start-a-term",
          state: "everyone",
          terms: { carry: [], leave: [] },
        },
      ],
    });
    expect(stale).toMatchObject({ ok: false, error: "invalid-input" });
    expect(stale.fieldErrors.terms).toBeTruthy();
    expect(Array.isArray(stale.terms)).toBe(true);
    expect(await w.stored()).toBe(before);

    const fall = ((await w.db.select().from(w.s.terms)) as any[]).find(
      (t) => t.name === "Fall 2027",
    );
    const ok = await w.actions.saveSwitchesFor(w.db, "system-admin", {
      changes: [
        { name: "roster", state: "everyone" },
        {
          name: "start-a-term",
          state: "everyone",
          terms: { carry: [], leave: [fall.id] },
        },
      ],
    });
    expect(ok).toMatchObject({ ok: true });
    const starts = (await w.db.select().from(w.s.termStarts)) as any[];
    expect(starts.find((t) => t.termId === fall.id)).toMatchObject({
      leftAloneBecause: "chosen",
    });
    expect((await w.audits()).map((a: any) => a.recordId).sort()).toEqual([
      "roster",
      "start-a-term",
    ]);
  });
});
