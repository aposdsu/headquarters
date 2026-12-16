// The family tree's server rules: who may change it, what is refused and what
// is stored. What the screens show is in family-tree.spec.ts.
//
// The interface these tests build to. Actions are in
// server/actions/family-tree.ts, are called as action(db, { memberId }, input)
// and sit behind the "family-tree" feature switch (off: "not-found").
//   setBigs     { memberId, bigs: [{ memberId, official }], familyId? }
//   setLittles  { memberId, littles: [{ memberId, official }] }
//       both replace the list and need "edit-the-family-tree". familyId applies
//       only when no official big remains, and changing it needs
//       "manage-families" too.
//   createFamily { name, lineIds, idempotencyKey }
//   updateFamily { familyId, name, lineIds }
//   deleteFamily { familyId }          these need "manage-families"
// Tables: families (id, name), familyLinks (bigId, littleId, official),
// lineFamilies (rootId, familyId); a line with no row is in No family.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ specifier);
}

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones.
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  while (open.length) await open.pop()!.close();
});

type Link = { bigId: string; littleId: string; official: boolean };
type Line = { rootId: string; familyId: string };

async function world(switchState = "everyone") {
  const { createTestDb } = await load("../support/db.ts");
  const s = await load("../../server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: true,
  });
  await insert(s.featureSwitches, { name: "family-tree", state: switchState });

  let n = 0;
  const member = async () =>
    (
      await insert(s.members, {
        firstName: "Test",
        lastName: `Person${++n}`,
        email: `person${n}@example.test`,
      })
    ).id;
  /** An actor with exactly these permissions. */
  const actorWith = async (...permissions: string[]) => {
    const memberId = await member();
    const role = await insert(s.roles, { name: `Role ${memberId}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, { roleId: role.id, termId: term.id, memberId });
    return { memberId };
  };

  const actions = await load("../../server/actions/family-tree.ts");
  const officer = await actorWith("edit-the-family-tree", "manage-families");

  const links = async () =>
    ((await db.select().from(s.familyLinks)) as Link[])
      .map((l) => link(l.bigId, l.littleId, l.official))
      .sort();
  const lines = async () =>
    ((await db.select().from(s.lineFamilies)) as Line[])
      .map((l) => `${l.rootId}:${l.familyId}`)
      .sort();
  const families = async () =>
    (await db.select().from(s.families)) as { id: string; name: string }[];

  const ok = (r: { ok: boolean }) => expect(r.ok, JSON.stringify(r)).toBe(true);
  const setBigs = (
    memberId: string,
    bigs: [string, boolean?][],
    familyId?: string,
    actor = officer,
  ) =>
    actions.setBigs(db, actor, {
      memberId,
      bigs: bigs.map(([id, official = true]) => ({ memberId: id, official })),
      ...(familyId === undefined ? {} : { familyId }),
    });
  const setLittles = (
    memberId: string,
    littles: [string, boolean?][],
    actor = officer,
  ) =>
    actions.setLittles(db, actor, {
      memberId,
      littles: littles.map(([id, official = true]) => ({
        memberId: id,
        official,
      })),
    });
  const createFamily = async (name: string, lineIds: string[] = []) => {
    ok(
      await actions.createFamily(db, officer, {
        name,
        lineIds,
        idempotencyKey: randomUUID(),
      }),
    );
    return (await families()).find((f) => f.name === name)!.id;
  };

  return {
    db,
    actions,
    officer,
    actorWith,
    member,
    links,
    lines,
    families,
    ok,
    setBigs,
    setLittles,
    createFamily,
  };
}

function link(big: string, little: string, official = true) {
  return `${big}>${little}:${official ? "official" : "unofficial"}`;
}

describe("bigs and littles", () => {
  it("Confirm adding a little from the big's end stores the same link as adding the big from the little's end, and each save replaces the list", async () => {
    const w = await world();
    const [a, b, c] = [await w.member(), await w.member(), await w.member()];

    w.ok(await w.setBigs(c, [[a], [b, false]]));
    expect(await w.links()).toEqual([link(a, c), link(b, c, false)].sort());
    w.ok(await w.setBigs(c, []));
    expect(await w.links()).toEqual([]);

    w.ok(await w.setLittles(a, [[c]]));
    w.ok(await w.setLittles(b, [[c, false]]));
    expect(await w.links()).toEqual([link(a, c), link(b, c, false)].sort());
    w.ok(await w.setLittles(a, []));
    expect(await w.links()).toEqual([link(b, c, false)]);
  });

  it("Confirm a loop and a member as their own big are refused from either end, and nothing is saved", async () => {
    const w = await world();
    const [a, b, c] = [await w.member(), await w.member(), await w.member()];
    w.ok(await w.setBigs(b, [[a]]));
    w.ok(await w.setBigs(c, [[b]]));
    const before = await w.links();

    for (const attempt of [
      () => w.setBigs(a, [[b]]),
      () => w.setBigs(a, [[c]]),
      () => w.setLittles(c, [[a]]),
      () => w.setBigs(a, [[a]]),
      () => w.setLittles(a, [[a]]),
    ]) {
      expect(await attempt()).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
    }
    expect(await w.links()).toEqual(before);
  });
});

describe("permissions and the feature switch", () => {
  it("Confirm someone without the family tree permissions is refused every family tree action, and each permission covers only its own", async () => {
    const w = await world();
    const [a, b] = [await w.member(), await w.member()];
    const familyId = await w.createFamily("Redwood");
    const nobody = await w.actorWith();
    const editor = await w.actorWith("edit-the-family-tree");
    const manager = await w.actorWith("manage-families");
    const familyCalls = (actor: { memberId: string }) => [
      () =>
        w.actions.createFamily(w.db, actor, {
          name: "Nope",
          lineIds: [],
          idempotencyKey: randomUUID(),
        }),
      () =>
        w.actions.updateFamily(w.db, actor, {
          familyId,
          name: "Nope",
          lineIds: [a],
        }),
      () => w.actions.deleteFamily(w.db, actor, { familyId }),
    ];

    for (const attempt of [
      () => w.setBigs(b, [[a]], undefined, nobody),
      () => w.setLittles(a, [[b]], nobody),
      () => w.setBigs(b, [[a]], undefined, manager),
      () => w.setLittles(a, [[b]], manager),
      ...familyCalls(nobody),
      ...familyCalls(editor),
      // Choosing a new line's family from Edit bigs needs both permissions.
      () => w.setBigs(b, [], familyId, editor),
    ]) {
      expect(await attempt()).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await w.links()).toEqual([]);
    expect(await w.lines()).toEqual([]);
    expect((await w.families()).map((f) => f.name)).toEqual(["Redwood"]);

    w.ok(await w.setBigs(b, [[a]], undefined, editor));
    w.ok(
      await w.actions.updateFamily(w.db, manager, {
        familyId,
        name: "Redwood",
        lineIds: [a],
      }),
    );
  });

  it("Confirm every family tree action answers not found while the family-tree switch is off", async () => {
    const w = await world("off");
    const [a, b] = [await w.member(), await w.member()];
    const familyId = randomUUID();
    for (const attempt of [
      () => w.setBigs(b, [[a]]),
      () => w.setLittles(a, [[b]]),
      () =>
        w.actions.createFamily(w.db, w.officer, {
          name: "Nope",
          lineIds: [],
          idempotencyKey: randomUUID(),
        }),
      () =>
        w.actions.updateFamily(w.db, w.officer, {
          familyId,
          name: "Nope",
          lineIds: [],
        }),
      () => w.actions.deleteFamily(w.db, w.officer, { familyId }),
    ]) {
      expect(await attempt()).toEqual({ ok: false, error: "not-found" });
    }
    expect(await w.links()).toEqual([]);
    expect(await w.families()).toEqual([]);
  });
});

describe("families", () => {
  it("Confirm lines can be put in a family, moved to another and taken out to No family, without changing anyone's big", async () => {
    const w = await world();
    const [a, b, c] = [await w.member(), await w.member(), await w.member()];
    w.ok(await w.setBigs(b, [[a]]));
    const redwood = await w.createFamily("Redwood", [a, c]);
    expect(await w.lines()).toEqual(
      [`${a}:${redwood}`, `${c}:${redwood}`].sort(),
    );

    const oak = await w.createFamily("Oak", [a]);
    expect(await w.lines()).toEqual([`${a}:${oak}`, `${c}:${redwood}`].sort());

    w.ok(
      await w.actions.updateFamily(w.db, w.officer, {
        familyId: redwood,
        name: "Redwood",
        lineIds: [],
      }),
    );
    expect(await w.lines()).toEqual([`${a}:${oak}`]);
    expect(await w.links()).toEqual([link(a, b)]);
  });

  it("Confirm removing a member's last official big can put their new line in a family", async () => {
    const w = await world();
    const [a, b] = [await w.member(), await w.member()];
    const redwood = await w.createFamily("Redwood", [a]);
    w.ok(await w.setBigs(b, [[a]]));
    w.ok(await w.setBigs(b, [], redwood));
    expect(await w.lines()).toEqual(
      [`${a}:${redwood}`, `${b}:${redwood}`].sort(),
    );
  });

  it("Confirm deleting a family moves its lines to No family and changes nobody's big or littles", async () => {
    const w = await world();
    const [a, b, c] = [await w.member(), await w.member(), await w.member()];
    w.ok(await w.setBigs(b, [[a], [c, false]]));
    const redwood = await w.createFamily("Redwood", [a]);
    const oak = await w.createFamily("Oak", [c]);
    const before = await w.links();

    w.ok(await w.actions.deleteFamily(w.db, w.officer, { familyId: redwood }));
    expect(await w.lines()).toEqual([`${c}:${oak}`]);
    expect((await w.families()).map((f) => f.name)).toEqual(["Oak"]);
    expect(await w.links()).toEqual(before);
  });
});
