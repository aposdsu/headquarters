// Acceptance tests for budgets, server side. Vitest + PGlite. The screens are
// in budgets.spec.ts (Playwright); with the switches off the pages are in
// budgets.switches-off.spec.ts.
//
// The interface these tests build to (written before any code). Budgets are
// behind the "ledger" feature switch.
//   server/actions/budgets.ts   (each needs "manage-the-ledger"; each call that works writes one audit
//                               entry named after the action, a refused one writes none)
//     createBudget(db, actor, { termId, groupId? | positionId?, name, cents }) -> data { id }
//         "budgets.create". Exactly one of groupId and positionId; `cents` is a whole number above 0.
//         A new budget lets the group's chair, or the position's holders, see it and nobody else chosen.
//         A second budget for the same group or position in a term is invalid-input with
//         "<Name> already has a <Term> budget."
//     updateBudget(db, actor, { budgetId, name, cents })    "budgets.update"
//     deleteBudget(db, actor, { budgetId })                 "budgets.delete"
//     setBudgetAudience(db, actor, { budgetId, holdersCanSee, execBoardCanSee,
//                                    people: { groupIds: string[], memberIds: string[] } })
//         "budgets.set-audience". Replaces the whole setting.
//   server/actions/ledger.ts    addEntry and editEntry also take `budgetId` (money out only; left out
//                               or null, the entry has no budget). The CSV has a "Budget" column.
//   server/budgets.ts
//     listBudgets(db, access, termId) -> [{ id, name, cents, spentCents, leftCents, overCents }]
//         `access` is loadAccess's. Only the budgets the member may see. leftCents is what's left, 0
//         when over; overCents is how far over, 0 when not.
//
// Who sees a budget: the chapter's Treasurer (whoever holds, this term, the position picked as
// Treasurer) and anyone with "Manage the ledger" see every one; others see one only when its
// setting covers them. The chapter's President (whoever holds, this term, the position picked as
// President, kept in chapter_settings "presidentPositionId") sees every budget and may change who
// sees each one (setBudgetAudience), but creating, editing and deleting stay "Manage the ledger".
//   server/budgets.ts
//     budgetAccessChanges(db, { treasurerPositionId, presidentPositionId }) (each an id or null)
//         -> { lose: [{ memberId, name }], gain: [{ memberId, name }] }: who would stop or start
//         seeing every budget this term if those were the chosen positions. Someone who keeps seeing
//         every budget ("Manage the ledger", or holding either chosen position) is in neither.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Papa from "papaparse";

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
  (await load("@root/server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");

type Seen = {
  id: string;
  name: string;
  cents: number;
  spentCents: number;
  leftCents: number;
  overCents: number;
};

async function world({
  switchState = "everyone",
}: { switchState?: "everyone" | "off" } = {}) {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const lastTerm = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });

  let n = 0;
  const member = async () => {
    n += 1;
    return insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
    });
  };
  const group = (name: string, isExecutiveBoard = false) =>
    insert(s.groups, { name, isExecutiveBoard });
  const position = (groupId: string, name: string) =>
    insert(s.positions, { groupId, name });
  const holder = async (positionId: string, termId: string = term.id) => {
    const m = await member();
    await db
      .insert(s.positionHolders)
      .values({ positionId, memberId: m.id, termId });
    return m;
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await db
        .insert(s.rolePermissions)
        .values({ roleId: role.id, permission });
    }
    await db
      .insert(s.grants)
      .values({ roleId: role.id, termId: term.id, memberId: m.id });
    return m;
  };

  const board = await group("Executive Board", true);
  const service = await group("Service Committee");
  const social = await group("Social Committee");
  const vpLeadership = await position(board.id, "VP Leadership");
  const historian = await position(board.id, "Historian");
  const treasurerPosition = await position(board.id, "Treasurer");
  const serviceChairPosition = await position(service.id, "Service Chair");
  const serviceHelper = await position(service.id, "Service Helper");

  // The Chair role an admin grants to a chair's position, found by the id
  // kept in the chapter's settings and never by its name.
  const chairRole = await insert(s.roles, { name: "Committee lead" });
  await db
    .insert(s.chapterSettings)
    .values({ name: "chairRoleId", value: chairRole.id });
  for (const t_ of [term, lastTerm]) {
    await db.insert(s.grants).values({
      roleId: chairRole.id,
      termId: t_.id,
      positionId: serviceChairPosition.id,
    });
  }
  await db
    .insert(s.chapterSettings)
    .values({ name: "treasurerPositionId", value: treasurerPosition.id });
  await db
    .insert(s.featureSwitches)
    .values({ name: "ledger", state: switchState });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const keeper = await grantedOnly("manage-the-ledger", "download-csvs");
  const actor = { memberId: keeper.id };

  const budgets = () => load("@root/server/actions/budgets.ts");
  const ledger = await load("@root/server/actions/ledger.ts");

  const createRaw = async (
    input: object,
    who: { memberId: string } | null = actor,
  ) =>
    (await budgets()).createBudget(db, who, {
      termId: term.id,
      groupId: service.id,
      name: "Service Committee",
      cents: 50000,
      ...input,
    });
  const create = async (input: object = {}) => {
    const r = await createRaw(input);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  const forPosition = (p: { id: string }, name: string, extra: object = {}) =>
    create({ groupId: undefined, positionId: p.id, name, ...extra });
  const audience = async (
    budgetId: string,
    input: object = {},
    who: { memberId: string } | null = actor,
  ) =>
    (await budgets()).setBudgetAudience(db, who, {
      budgetId,
      holdersCanSee: true,
      execBoardCanSee: false,
      people: { groupIds: [], memberIds: [] },
      ...input,
    });
  const spend = (
    budgetId: string | null | undefined,
    amount: string,
    extra: object = {},
  ) =>
    ledger.addEntry(db, actor, {
      direction: "out",
      date: "2027-02-01",
      amount,
      category: "Supplies",
      note: "Paint",
      budgetId,
      ...extra,
    });
  const spent = async (budgetId: string, amount: string) => {
    const r = await spend(budgetId, amount);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  const list = async (
    who: { id: string },
    termId: string = term.id,
  ): Promise<Seen[]> => {
    const { loadAccess } = await load("@root/server/permissions/check.ts");
    const { listBudgets } = await load("@root/server/budgets.ts");
    return listBudgets(db, await loadAccess(db, who.id), termId);
  };
  const sees = async (who: { id: string }, termId?: string) =>
    (await list(who, termId)).map((b) => b.name).sort();
  const audit = async () =>
    ((await db.select().from(s.auditLog)) as { action: string }[])
      .map((a) => a.action)
      .filter((a) => a.startsWith("budgets."));
  const rows = async () =>
    (await db.select().from(s.budgets)) as {
      id: string;
      name: string;
      cents: number;
      holdersCanSee: boolean;
      execBoardCanSee: boolean;
    }[];

  return {
    ...t,
    s,
    term,
    lastTerm,
    member,
    group,
    position,
    holder,
    grantedOnly,
    board,
    service,
    social,
    vpLeadership,
    historian,
    treasurerPosition,
    serviceChairPosition,
    serviceHelper,
    keeper,
    actor,
    budgets,
    ledger,
    createRaw,
    create,
    forPosition,
    audience,
    spend,
    spent,
    list,
    sees,
    audit,
    rows,
  };
}

const messages = (r: { fieldErrors?: Record<string, string[]> }) =>
  Object.values(r.fieldErrors ?? {}).flat();

describe("Giving a group or a position a budget", () => {
  it("Confirm a budget for one group or one position for a term is listed with its amount, nothing spent and all of it left", async () => {
    const w = await world();
    const groupBudget = await w.create();
    await w.forPosition(w.historian, "Historian", { cents: 7500 });
    const listed = await w.list(w.keeper);
    expect(listed).toHaveLength(2);
    expect(listed.find((b) => b.id === groupBudget)).toMatchObject({
      name: "Service Committee",
      cents: 50000,
      spentCents: 0,
      leftCents: 50000,
      overCents: 0,
    });
    expect(listed.find((b) => b.name === "Historian")).toMatchObject({
      cents: 7500,
      leftCents: 7500,
    });
    expect(await w.sees(w.keeper, w.lastTerm.id)).toEqual([]);
    expect(await w.audit()).toEqual(["budgets.create", "budgets.create"]);
  });

  it("Confirm a budget given both a group and a position, or neither, is refused and nothing is saved", async () => {
    const w = await world();
    for (const input of [
      { groupId: w.service.id, positionId: w.historian.id },
      { groupId: undefined, positionId: undefined },
    ]) {
      const r = await w.createRaw(input);
      expect(r, JSON.stringify(r)).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
    }
    expect(await w.rows()).toEqual([]);
    expect(await w.audit()).toEqual([]);
  });

  it("Confirm a second budget for the same group or position in a term, or one of nothing, is refused", async () => {
    const w = await world();
    await w.create();
    await w.forPosition(w.historian, "Historian");
    const again = await w.createRaw({});
    expect(again).toMatchObject({ ok: false, error: "invalid-input" });
    expect(messages(again)).toContain(
      "Service Committee already has a Spring 2027 budget.",
    );
    const positionAgain = await w.createRaw({
      groupId: undefined,
      positionId: w.historian.id,
      name: "Historian",
    });
    expect(messages(positionAgain)).toContain(
      "Historian already has a Spring 2027 budget.",
    );
    const nothing = await w.createRaw({ groupId: w.social.id, cents: 0 });
    expect(nothing).toMatchObject({ ok: false, error: "invalid-input" });
    // Another term is another budget.
    await w.create({ termId: w.lastTerm.id });
    expect(await w.rows()).toHaveLength(3);
  });

  it("Confirm Manage the ledger can change and delete a budget, and someone without it can't create, change or delete one", async () => {
    const w = await world();
    const id = await w.create();
    const plain = { memberId: (await w.member()).id };
    const actions = await w.budgets();
    expect(await w.createRaw({ groupId: w.social.id }, plain)).toMatchObject({
      ok: false,
      error: "forbidden",
    });
    expect(
      await actions.updateBudget(w.db, plain, {
        budgetId: id,
        name: "Mine",
        cents: 1,
      }),
    ).toMatchObject({ ok: false, error: "forbidden" });
    expect(
      await actions.deleteBudget(w.db, plain, { budgetId: id }),
    ).toMatchObject({ ok: false, error: "forbidden" });
    expect(await w.audit()).toEqual(["budgets.create"]);

    const changed = await actions.updateBudget(w.db, w.actor, {
      budgetId: id,
      name: "Service Committee",
      cents: 60000,
    });
    expect(changed.ok, JSON.stringify(changed)).toBe(true);
    expect((await w.list(w.keeper))[0]!.cents).toBe(60000);
    const deleted = await actions.deleteBudget(w.db, w.actor, {
      budgetId: id,
    });
    expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
    expect(await w.rows()).toEqual([]);
    expect(await w.audit()).toEqual([
      "budgets.create",
      "budgets.update",
      "budgets.delete",
    ]);
  });
});

describe("Spending against a budget", () => {
  it("Confirm spending recorded against a budget is in the ledger as money out, and the budget shows what's left", async () => {
    const w = await world();
    const id = await w.create();
    const entry = await w.spent(id, "240.00");
    const { listLedger } = await load("@root/server/ledger.ts");
    expect((await listLedger(w.db)).entries).toEqual([
      expect.objectContaining({
        id: entry,
        direction: "out",
        amountCents: 24000,
      }),
    ]);
    expect((await w.list(w.keeper))[0]).toMatchObject({
      spentCents: 24000,
      leftCents: 26000,
      overCents: 0,
    });
  });

  it("Confirm changing or deleting spending, or moving it off a budget, changes what's left", async () => {
    const w = await world();
    const id = await w.create();
    const entry = await w.spent(id, "240.00");
    const other = await w.spent(id, "10.00");
    const edit = (amount: string, budgetId: string | null) =>
      w.ledger.editEntry(w.db, w.actor, {
        id: entry,
        direction: "out",
        date: "2027-02-01",
        amount,
        category: "Supplies",
        note: "Paint",
        budgetId,
      });
    expect((await edit("100.00", id)).ok).toBe(true);
    expect((await w.list(w.keeper))[0]!.spentCents).toBe(11000);
    expect((await edit("100.00", null)).ok).toBe(true);
    expect((await w.list(w.keeper))[0]!.spentCents).toBe(1000);
    expect((await w.ledger.deleteEntry(w.db, w.actor, { id: other })).ok).toBe(
      true,
    );
    expect((await w.list(w.keeper))[0]).toMatchObject({
      spentCents: 0,
      leftCents: 50000,
    });
  });

  it("Confirm money in can't be recorded or changed to count against a budget", async () => {
    const w = await world();
    const id = await w.create();
    const refused = await w.spend(id, "5.00", { direction: "in" });
    expect(refused).toMatchObject({ ok: false, error: "invalid-input" });
    const entry = await w.spent(id, "5.00");
    const edited = await w.ledger.editEntry(w.db, w.actor, {
      id: entry,
      direction: "in",
      date: "2027-02-01",
      amount: "5.00",
      category: "Supplies",
      note: "Paint",
      budgetId: id,
    });
    expect(edited).toMatchObject({ ok: false, error: "invalid-input" });
    expect((await w.list(w.keeper))[0]!.spentCents).toBe(500);
  });

  it("Confirm spending over a budget is allowed and the budget shows as over, by how much", async () => {
    const w = await world();
    const id = await w.create();
    await w.spent(id, "500.00");
    expect((await w.list(w.keeper))[0]).toMatchObject({
      leftCents: 0,
      overCents: 0,
    });
    await w.spent(id, "35.00");
    expect((await w.list(w.keeper))[0]).toMatchObject({
      spentCents: 53500,
      leftCents: 0,
      overCents: 3500,
    });
  });

  it("Confirm the ledger's CSV names each entry's budget in a Budget column", async () => {
    const w = await world();
    const id = await w.create();
    await w.spent(id, "12.00");
    await w.spend(null, "3.00", { note: "Stamps" });
    const r = await w.ledger.downloadLedger(w.db, w.actor, {});
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const { data } = Papa.parse<Record<string, string>>(
      (r.data.csv as string).replace(/^\uFEFF/, ""),
      { header: true, skipEmptyLines: true },
    );
    const byNote = Object.fromEntries(data.map((d) => [d.Note, d.Budget]));
    expect(byNote.Paint).toBe("Service Committee");
    expect(byNote.Stamps).toBeDefined();
    expect(byNote.Stamps).not.toBe("Service Committee");
  });
});

describe("Who can see a budget", () => {
  it("Confirm a new group budget is seen by the group's chair that term and nobody else in the group or the executive board", async () => {
    const w = await world();
    await w.create();
    expect((await w.rows())[0]).toMatchObject({
      holdersCanSee: true,
      execBoardCanSee: false,
    });
    const chair = await w.holder(w.serviceChairPosition.id);
    const lastChair = await w.holder(w.serviceChairPosition.id, w.lastTerm.id);
    const helper = await w.holder(w.serviceHelper.id);
    const officer = await w.holder(w.vpLeadership.id);
    expect(await w.sees(chair)).toEqual(["Service Committee"]);
    for (const other of [lastChair, helper, officer, await w.member()]) {
      expect(await w.sees(other)).toEqual([]);
    }
  });

  it("Confirm a group budget has no chair while the chapter has no Chair role", async () => {
    const w = await world();
    await w.create();
    const chair = await w.holder(w.serviceChairPosition.id);
    await w.db.delete(w.s.chapterSettings);
    expect(await w.sees(chair)).toEqual([]);
  });

  it("Confirm a new position budget is seen by the position's holders that term and nobody else", async () => {
    const w = await world();
    await w.forPosition(w.vpLeadership, "VP Leadership");
    const now = await w.holder(w.vpLeadership.id);
    const before = await w.holder(w.vpLeadership.id, w.lastTerm.id);
    const neighbor = await w.holder(w.historian.id);
    expect(await w.sees(now)).toEqual(["VP Leadership"]);
    expect(await w.sees(before)).toEqual([]);
    expect(await w.sees(neighbor)).toEqual([]);
  });

  it("Confirm the executive board, named members and groups can be added in any mix, and unticking or removing them takes the budget away", async () => {
    const w = await world();
    const id = await w.create();
    const chair = await w.holder(w.serviceChairPosition.id);
    const officer = await w.holder(w.historian.id);
    const named = await w.member();
    const socialRole = await w.position(w.social.id, "Social Helper");
    const inGroup = await w.holder(socialRole.id);
    const outsider = await w.member();

    const added = await w.audience(id, {
      execBoardCanSee: true,
      people: { groupIds: [w.social.id], memberIds: [named.id] },
    });
    expect(added.ok, JSON.stringify(added)).toBe(true);
    for (const viewer of [chair, officer, named, inGroup]) {
      expect(await w.sees(viewer)).toEqual(["Service Committee"]);
    }
    expect(await w.sees(outsider)).toEqual([]);

    const removed = await w.audience(id, { holdersCanSee: false });
    expect(removed.ok, JSON.stringify(removed)).toBe(true);
    for (const viewer of [chair, officer, named, inGroup]) {
      expect(await w.sees(viewer)).toEqual([]);
    }
  });

  it("Confirm someone a budget doesn't cover is sent only the budgets that do cover them", async () => {
    const w = await world();
    const mine = await w.create();
    await w.create({ groupId: w.social.id, name: "Social Committee" });
    const viewer = await w.member();
    await w.audience(mine, {
      people: { groupIds: [], memberIds: [viewer.id] },
    });
    expect(await w.sees(viewer)).toEqual(["Service Committee"]);
  });

  it("Confirm this term's Treasurer and anyone with Manage the ledger see every budget, and last term's Treasurer doesn't", async () => {
    const w = await world();
    const a = await w.create();
    await w.create({ groupId: w.social.id, name: "Social Committee" });
    await w.audience(a, { holdersCanSee: false });
    const treasurer = await w.holder(w.treasurerPosition.id);
    const last = await w.holder(w.treasurerPosition.id, w.lastTerm.id);
    const both = ["Service Committee", "Social Committee"];
    expect(await w.sees(treasurer)).toEqual(both);
    expect(await w.sees(w.keeper)).toEqual(both);
    expect(await w.sees(last)).toEqual([]);
  });

  it("Confirm Manage the ledger can change who sees a budget at any time, each change is audited, and anyone else is refused", async () => {
    const w = await world();
    const id = await w.create();
    const chair = await w.holder(w.serviceChairPosition.id);
    const treasurer = await w.holder(w.treasurerPosition.id);
    const named = await w.member();
    // Seeing a budget, even every budget as the Treasurer does, isn't enough.
    for (const who of [chair, treasurer, await w.member()]) {
      const r = await w.audience(
        id,
        { execBoardCanSee: true },
        { memberId: who.id },
      );
      expect(r).toMatchObject({ ok: false, error: "forbidden" });
    }
    expect((await w.rows())[0]!.execBoardCanSee).toBe(false);
    expect(await w.audit()).toEqual(["budgets.create"]);

    expect((await w.audience(id, { execBoardCanSee: true })).ok).toBe(true);
    await w.spent(id, "1.00");
    const again = await w.audience(id, {
      people: { groupIds: [], memberIds: [named.id] },
    });
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect(await w.sees(named)).toEqual(["Service Committee"]);
    expect(await w.audit()).toEqual([
      "budgets.create",
      "budgets.set-audience",
      "budgets.set-audience",
    ]);
  });
});

describe("Budgets behind the ledger switch", () => {
  it("Confirm every budget change answers not found while the ledger switch is off", async () => {
    const w = await world({ switchState: "off" });
    const actions = await w.budgets();
    const budgetId = "00000000-0000-4000-8000-000000000000";
    const results = [
      await w.createRaw({}),
      await actions.updateBudget(w.db, w.actor, {
        budgetId,
        name: "x",
        cents: 100,
      }),
      await actions.deleteBudget(w.db, w.actor, { budgetId }),
      await w.audience(budgetId),
    ];
    for (const r of results) {
      expect(r).toMatchObject({ ok: false, error: "not-found" });
    }
    expect(await w.rows()).toEqual([]);
  });
});

type World = Awaited<ReturnType<typeof world>>;

/** Picks this position as the President, as setup and Settings save it. */
async function pickPresident(w: World, positionId: string) {
  await w.db
    .insert(w.s.chapterSettings)
    .values({ name: "presidentPositionId", value: positionId });
}

/** Two budgets whose own settings cover nobody. */
async function twoHiddenBudgets(w: World) {
  const a = await w.create();
  const b = await w.create({
    groupId: w.social.id,
    name: "Social Committee",
  });
  for (const id of [a, b]) await w.audience(id, { holdersCanSee: false });
  return [a, b] as const;
}

const BOTH = ["Service Committee", "Social Committee"];

describe("The President and budgets", () => {
  it("Confirm the President, once chosen, sees every budget and changes who can see each one without Manage the ledger, and still can't create, edit or delete one", async () => {
    const w = await world();
    const [a, b] = await twoHiddenBudgets(w);
    const chief = await w.position(w.board.id, "Chapter Lead");
    const president = await w.holder(chief.id);
    const last = await w.holder(chief.id, w.lastTerm.id);
    const as = { memberId: president.id };

    // With no President chosen, budgets work as before.
    expect(await w.sees(president)).toEqual([]);
    expect(await w.audience(a, {}, as)).toMatchObject({
      ok: false,
      error: "forbidden",
    });

    await pickPresident(w, chief.id);
    expect(await w.sees(president)).toEqual(BOTH);
    for (const id of [a, b]) {
      const r = await w.audience(id, { execBoardCanSee: true }, as);
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    expect((await w.rows()).map((r) => r.execBoardCanSee)).toEqual([
      true,
      true,
    ]);

    const actions = await w.budgets();
    for (const r of [
      await w.createRaw({ groupId: w.board.id, name: "Board" }, as),
      await actions.updateBudget(w.db, as, {
        budgetId: a,
        name: "x",
        cents: 100,
      }),
      await actions.deleteBudget(w.db, as, { budgetId: a }),
    ]) {
      expect(r).toMatchObject({ ok: false, error: "forbidden" });
    }
    expect(await w.rows()).toHaveLength(2);

    // Last term's holder is not the President.
    await w.audience(a, { holdersCanSee: false });
    await w.audience(b, { holdersCanSee: false });
    expect(await w.sees(last)).toEqual([]);
    expect(await w.audience(a, {}, { memberId: last.id })).toMatchObject({
      ok: false,
      error: "forbidden",
    });
  });

  it("Confirm budgets follow the chosen President position and its holder this term, never a position's name", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    await twoHiddenBudgets(w);
    const chief = await w.position(w.board.id, "President");
    const namedOnly = await w.position(w.social.id, "President");
    const president = await w.holder(chief.id);
    const impostor = await w.holder(namedOnly.id);
    await pickPresident(w, chief.id);

    await w.db
      .update(w.s.positions)
      .set({ name: "Grand Poobah" })
      .where(eq(w.s.positions.id, chief.id));
    expect(await w.sees(president)).toEqual(BOTH);
    expect(await w.sees(impostor)).toEqual([]);

    // A new term with a new holder: the old one loses it, the new one has it.
    await w.db
      .update(w.s.terms)
      .set({ isCurrent: false })
      .where(eq(w.s.terms.id, w.term.id));
    const [next] = await w.db
      .insert(w.s.terms)
      .values({
        name: "Fall 2027",
        startsOn: "2027-08-23",
        endsOn: "2027-12-17",
        isCurrent: true,
      })
      .returning();
    const successor = await w.holder(chief.id, next.id);
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-09-10T20:00:00Z"),
    );
    expect(await w.sees(successor, w.term.id)).toEqual(BOTH);
    expect(await w.sees(president, w.term.id)).toEqual([]);
  });

  it("Confirm who starts and stops seeing every budget leaves out anyone who still sees it another way", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const chief = await w.position(w.board.id, "Chapter Lead");
    const other = await w.position(w.board.id, "Second Lead");
    const empty = await w.position(w.board.id, "Nobody");
    const president = await w.holder(chief.id);
    const successor = await w.holder(other.id);
    await w.holder(other.id, w.lastTerm.id);
    const treasurer = await w.holder(w.treasurerPosition.id);
    // Holds the second position and has Manage the ledger already.
    await w.db.insert(w.s.positionHolders).values({
      positionId: other.id,
      memberId: w.keeper.id,
      termId: w.term.id,
    });
    await pickPresident(w, chief.id);

    const person = async (m: { id: string }) => {
      const [row] = await w.db
        .select()
        .from(w.s.members)
        .where(eq(w.s.members.id, m.id));
      return { memberId: m.id, name: `${row.firstName} ${row.lastName}` };
    };
    const changes = async (
      treasurerPositionId: string | null,
      presidentPositionId: string | null,
    ) => {
      const { budgetAccessChanges } = await load("@root/server/budgets.ts");
      const r = await budgetAccessChanges(w.db, {
        treasurerPositionId,
        presidentPositionId,
      });
      const sorted = (list: { memberId: string }[]) =>
        [...list].sort((x, y) => x.memberId.localeCompare(y.memberId));
      return { lose: sorted(r.lose), gain: sorted(r.gain) };
    };
    const t = w.treasurerPosition.id;
    const none = { lose: [], gain: [] };
    const presidentLoses = { lose: [await person(president)], gain: [] };

    // Nothing changes, or the two only swap positions.
    expect(await changes(t, chief.id)).toEqual(none);
    expect(await changes(chief.id, t)).toEqual(none);
    expect(await changes(t, other.id)).toEqual({
      lose: [await person(president)],
      gain: [await person(successor)],
    });
    expect(await changes(t, null)).toEqual(presidentLoses);
    expect(await changes(t, empty.id)).toEqual(presidentLoses);
    expect(await changes(null, chief.id)).toEqual({
      lose: [await person(treasurer)],
      gain: [],
    });
    expect((await changes(empty.id, empty.id)).lose).toHaveLength(2);
  });
});
