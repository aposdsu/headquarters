// Acceptance tests for automatic late fees, server side.
// Vitest + PGlite. The settings page is in late-fees.alone.spec.ts.
//
// The interface these tests build to (written before any code), on top of
// the dues actions and reads in dues.test.ts:
//   server/actions/dues.ts    (permission "manage-dues-and-fees", feature switch "dues")
//     setLateFees(db, actor, { enabled: boolean, amount: string, graceDays: number })
//         Late fees are off until turned on. Amount and graceDays matter only when enabled;
//         a refusal is { ok: false, error: "invalid-input", fieldErrors } keyed "amount" / "graceDays".
//     getLateFees(db) -> { enabled: boolean, amountCents: number | null, graceDays: number | null }
//   server/dues.ts
//     addLateFees(db): on the day after a term's due date plus the grace period (chapter
//         time zone), adds one late fee to each member who still owes that term's dues.
//         Safe to run again: it adds nothing a member already has. It never adds one for
//         a term whose grace period had already ended when late fees were turned on,
//         and never for one-off fees.
//     recordPayment takes a charge: { kind: "dues", termId } | { kind: "fee", feeId } | { kind: "late-fee", termId };
//         a late fee is paid by a payment recorded against it, and is refused until the member has one.
//     getAccount(db, id).charges and getWhatIOwe(db, actor).charges gain
//         { kind: "late-fee", name: "Late fee", amountCents,
//           detail: "Spring 2027 dues not paid by Fri, Mar 26" }   (due date plus grace period)
//   server/jobs/handlers.ts   `dailyTasks` includes a task that calls addLateFees(db).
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

// Dues are due Fri, Mar 19 2027. With 7 days' grace the fee is added on Sat, Mar 27.
const BEFORE_FEE = "2027-03-26T20:00:00Z";
const FEE_DAY = "2027-03-27T20:00:00Z";
const LATER = "2027-04-05T20:00:00Z";

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(new Date("2027-02-10T20:00:00Z"));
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
  const actives = await insert(s.accountTypes, { name: "Actives" });
  const alumni = await insert(s.accountTypes, { name: "Alumni" });
  let n = 0;
  const member = async (typeId?: string) => {
    n += 1;
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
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
  await insert(s.featureSwitches, { name: "dues", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const actions = await load("@root/server/actions/dues.ts");
  const reads = await load("@root/server/dues.ts");
  const treasurer = await grantedOnly("manage-dues-and-fees");
  const actor = { memberId: treasurer.id };
  const setDues = (amount = "85.00") =>
    actions.setDues(db, actor, {
      termId: term.id,
      dueOn: "2027-03-19",
      amounts: [{ accountTypeId: actives.id, amount }],
    });
  await setDues();
  const lateFees = (
    enabled = true,
    amount = "10.00",
    graceDays = 7,
    as = actor,
  ) => actions.setLateFees(db, as, { enabled, amount, graceDays });
  const on = async (at = "2027-02-10T20:00:00Z") => {
    clock.pinClock(new Date(at));
    const r = await lateFees();
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const runOn = async (at: string) => {
    clock.pinClock(new Date(at));
    await reads.addLateFees(db);
  };
  return {
    ...t,
    s,
    term,
    actives,
    alumni,
    member,
    grantedOnly,
    actions,
    reads,
    actor,
    clock,
    lateFees,
    setDues,
    on,
    runOn,
    // A payment can't be dated after today, so the clock moves to the day paid.
    pay: async (
      memberId: string,
      amount: string,
      paidOn = "2027-03-10",
      charge: object = { kind: "dues", termId: term.id },
    ) => {
      clock.pinClock(new Date(`${paidOn}T20:00:00Z`));
      const r = await actions.recordPayment(db, actor, {
        memberId,
        charge,
        amount,
        paidOn,
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return r;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    account: async (id: string) => (await reads.getAccount(db, id)) as any,
    /* eslint-disable @typescript-eslint/no-explicit-any */

    mine: async (id: string) =>
      (await reads.getWhatIOwe(db, { memberId: id })) as any,
    lateCharges: async (id: string) =>
      ((await reads.getAccount(db, id)).charges as any[]).filter(
        (c) => c.kind === "late-fee",
      ),
  };
}

describe("The late fee settings", () => {
  it("Confirm late fees are off to start, and the Treasurer turns them on with an amount and a grace period", async () => {
    const w = await world();
    expect(await w.reads.getLateFees(w.db)).toMatchObject({ enabled: false });
    const r = await w.lateFees(true, "10.00", 7);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.reads.getLateFees(w.db)).toEqual({
      enabled: true,
      amountCents: 1000,
      graceDays: 7,
    });
    const off = await w.lateFees(false, "", 0);
    expect(off.ok, JSON.stringify(off)).toBe(true);
    expect(await w.reads.getLateFees(w.db)).toMatchObject({ enabled: false });
  });

  it("Confirm turning late fees on without a usable amount or grace period is refused and nothing is saved", async () => {
    const w = await world();
    expect(await w.lateFees(true, "", 7)).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { amount: expect.anything() },
    });
    expect(await w.lateFees(true, "abc", 7)).toMatchObject({ ok: false });
    expect(await w.lateFees(true, "10.00", -1)).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { graceDays: expect.anything() },
    });
    expect(await w.reads.getLateFees(w.db)).toMatchObject({ enabled: false });
  });

  it("Confirm only 'manage dues and fees' may change late fees, the change is audited, and nothing works with the dues switch off", async () => {
    const w = await world();
    const nobody = await w.grantedOnly();
    expect(
      await w.lateFees(true, "10.00", 7, { memberId: nobody.id }),
    ).toMatchObject({
      ok: false,
    });
    expect(await w.lateFees(true, "10.00", 7, null as never)).toMatchObject({
      ok: false,
    });
    expect(await w.reads.getLateFees(w.db)).toMatchObject({ enabled: false });
    const before = (await w.db.select().from(w.s.auditLog)).length;
    expect((await w.lateFees()).ok).toBe(true);
    const rows = await w.db.select().from(w.s.auditLog);
    expect(rows.length).toBe(before + 1);
    expect(rows.at(-1).actorMemberId).toBe(w.actor.memberId);

    await w.db.update(w.s.featureSwitches).set({ state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(await w.lateFees(false, "", 0)).toMatchObject({ ok: false });
  });
});

describe("Adding late fees", () => {
  it("Confirm nothing is added while late fees are off, however long dues are overdue", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id);
    await w.runOn(LATER);
    await w.runOn("2027-09-01T20:00:00Z");
    expect(await w.lateCharges(jordan.id)).toEqual([]);
    expect((await w.account(jordan.id)).owedCents).toBe(8500);
  });

  it("Confirm nothing is added if late fees were turned off again before the grace period ended", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id);
    await w.on();
    expect((await w.lateFees(false, "", 0)).ok).toBe(true);
    await w.runOn(FEE_DAY);
    expect(await w.lateCharges(jordan.id)).toEqual([]);
  });

  it("Confirm a member who still owes dues gets one late fee the day after the grace period, added to what they owe and shown to them", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id);
    await w.on();

    await w.runOn(BEFORE_FEE);
    expect(await w.lateCharges(jordan.id)).toEqual([]);
    expect((await w.account(jordan.id)).owedCents).toBe(8500);

    await w.runOn(FEE_DAY);
    expect(await w.lateCharges(jordan.id)).toEqual([
      expect.objectContaining({
        kind: "late-fee",
        name: "Late fee",
        amountCents: 1000,
        detail: "Spring 2027 dues not paid by Fri, Mar 26",
      }),
    ]);
    expect((await w.account(jordan.id)).owedCents).toBe(9500);
    const mine = await w.mine(jordan.id);
    expect(mine.owedCents).toBe(9500);
    expect(mine.charges).toContainEqual(
      expect.objectContaining({
        kind: "late-fee",
        name: "Late fee",
        amountCents: 1000,
      }),
    );
  });

  it("Confirm the daily sweep adds the late fee, and a retried sweep adds no second one", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id);
    await w.on();
    w.clock.pinClock(new Date(FEE_DAY));
    const { dailyTasks } = await load("@root/server/jobs/handlers.ts");
    // Other tasks reach outside the database; only the late fee matters here.
    const sweep = async () => {
      for (const task of dailyTasks)
        await task({ db: w.db, qstash: null }).catch(() => {});
    };
    await sweep();
    expect(await w.lateCharges(jordan.id)).toHaveLength(1);
    await sweep();
    expect(await w.lateCharges(jordan.id)).toHaveLength(1);
    expect((await w.account(jordan.id)).owedCents).toBe(9500);
  });

  it("Confirm running the job again, on the same day or later, adds no second fee, even after part of the dues is paid", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id);
    await w.on();
    await w.runOn(FEE_DAY);
    await w.runOn(FEE_DAY);
    await w.runOn(LATER);
    expect(await w.lateCharges(jordan.id)).toHaveLength(1);
    expect((await w.pay(jordan.id, "20.00", "2027-03-28")).ok).toBe(true);
    await w.runOn("2027-04-20T20:00:00Z");
    expect(await w.lateCharges(jordan.id)).toHaveLength(1);
    expect((await w.account(jordan.id)).owedCents).toBe(7500);
  });

  it("Confirm a member who paid their dues in full before the deadline gets no fee, and neither does one who paid in full during the grace period", async () => {
    const w = await world();
    const early = await w.member(w.actives.id);
    const inGrace = await w.member(w.actives.id);
    const partly = await w.member(w.actives.id);
    await w.pay(early.id, "85.00", "2027-03-10");
    await w.pay(inGrace.id, "85.00", "2027-03-24");
    await w.pay(partly.id, "40.00", "2027-03-10");
    await w.on();
    await w.runOn(FEE_DAY);
    expect(await w.lateCharges(early.id)).toEqual([]);
    expect(await w.lateCharges(inGrace.id)).toEqual([]);
    expect((await w.account(early.id)).owedCents).toBe(0);
    expect(await w.lateCharges(partly.id)).toHaveLength(1);
  });

  it("Confirm a member who owes only a one-off fee, however overdue, gets no late fee", async () => {
    const w = await world();
    const alum = await w.member(w.alumni.id);
    for (const m of [alum]) {
      const r = await w.actions.addFee(w.db, w.actor, {
        name: "Spring formal",
        amount: "40.00",
        memberIds: [m.id],
      });
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    await w.on();
    await w.runOn(FEE_DAY);
    await w.runOn(LATER);
    expect(await w.lateCharges(alum.id)).toEqual([]);
    expect((await w.account(alum.id)).owedCents).toBe(4000);
  });

  it("Confirm a member who owes dues and a one-off fee gets one late fee, for the dues", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id);
    await w.actions.addFee(w.db, w.actor, {
      name: "Spring formal",
      amount: "40.00",
      memberIds: [jordan.id],
    });
    await w.on();
    await w.runOn(FEE_DAY);
    expect(await w.lateCharges(jordan.id)).toHaveLength(1);
    expect((await w.account(jordan.id)).owedCents).toBe(13500);
  });
});

describe("Late fees on inherited dues", () => {
  it("Confirm a member who owes inherited dues gets the late fee, and one whose type has dues of $0 or who paid the inherited amount gets none", async () => {
    const w = await world();
    const type = async (name: string) =>
      (
        await w.db
          .insert(w.s.accountTypes)
          .values({ name, buildsOnId: w.actives.id })
          .returning()
      )[0] as { id: string };
    const associates = await type("Associates");
    const honorary = await type("Honorary");
    const owes = await w.member(associates.id);
    const paid = await w.member(associates.id);
    const free = await w.member(honorary.id);
    const set = await w.actions.setDues(w.db, w.actor, {
      termId: w.term.id,
      dueOn: "2027-03-19",
      amounts: [{ accountTypeId: honorary.id, amount: "0.00" }],
    });
    expect(set.ok, JSON.stringify(set)).toBe(true);
    await w.on();
    await w.pay(paid.id, "85.00");

    await w.runOn(FEE_DAY);

    expect(await w.lateCharges(owes.id)).toHaveLength(1);
    expect((await w.account(owes.id)).owedCents).toBe(9500);
    expect(await w.lateCharges(paid.id)).toEqual([]);
    expect(await w.lateCharges(free.id)).toEqual([]);
    expect((await w.account(free.id)).owedCents).toBe(0);
  });
});

describe("Never back in time", () => {
  it("Confirm turning late fees on after a term's grace period has ended adds no late fees for that term's dues, then or later", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id);
    await w.on("2027-04-02T20:00:00Z");
    await w.runOn("2027-04-02T20:00:00Z");
    await w.runOn(LATER);
    await w.runOn("2027-06-01T20:00:00Z");
    expect(await w.lateCharges(jordan.id)).toEqual([]);
    expect((await w.account(jordan.id)).owedCents).toBe(8500);
  });

  it("Confirm raising the grace period or the amount after the fee day does not add fees to dues whose grace period already ended", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id);
    await w.on("2027-04-02T20:00:00Z");
    clockTo(w, "2027-04-03T20:00:00Z");
    expect((await w.lateFees(true, "25.00", 30)).ok).toBe(true);
    await w.runOn("2027-04-20T20:00:00Z");
    expect(await w.lateCharges(jordan.id)).toEqual([]);
  });
});

function clockTo(w: { clock: { pinClock(d: Date): void } }, at: string) {
  w.clock.pinClock(new Date(at));
}

describe("Late fees and payments toward one charge", () => {
  it("Confirm dues paid in full before a fee is added stay paid, the fee shows what it costs, and the member gets no late fee", async () => {
    // The fee is due before the dues, which is where a payment spread
    // oldest-first would have gone to the fee instead.
    for (const feeDueOn of ["2027-03-15", "2027-03-25"]) {
      const w = await world();
      const jordan = await w.member(w.actives.id);
      await w.pay(jordan.id, "85.00", "2027-03-10");
      w.clock.pinClock(new Date("2027-03-12T20:00:00Z"));
      const added = await w.actions.addFee(w.db, w.actor, {
        name: "Spring formal",
        amount: "20.00",
        dueOn: feeDueOn,
        memberIds: [jordan.id],
      });
      expect(added.ok, JSON.stringify(added)).toBe(true);
      await w.on("2027-03-12T20:00:00Z");
      await w.runOn(FEE_DAY);
      await w.runOn(LATER);
      const a = await w.account(jordan.id);
      expect(a.charges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: "dues", paidCents: 8500 }),
          expect.objectContaining({
            kind: "fee",
            amountCents: 2000,
            paidCents: 0,
          }),
        ]),
      );
      expect(a.owedCents).toBe(2000);
      expect(await w.lateCharges(jordan.id)).toEqual([]);
    }
  });

  it("Confirm a member who paid only toward a fee still gets the late fee for unpaid dues, and one who paid the dues in full does not", async () => {
    const w = await world();
    await w.setDues("40.00");
    const feeOnly = await w.member(w.actives.id);
    const duesPaid = await w.member(w.actives.id);
    const fee = await w.actions.addFee(w.db, w.actor, {
      name: "Spring formal",
      amount: "40.00",
      memberIds: [feeOnly.id, duesPaid.id],
    });
    const feeId = fee.data.id as string;
    // Equal amounts, with the dues due first: spreading would have put the
    // fee payment on the dues.
    await w.pay(feeOnly.id, "40.00", "2027-03-10", { kind: "fee", feeId });
    await w.pay(duesPaid.id, "40.00", "2027-03-10");
    await w.on("2027-03-11T20:00:00Z");
    await w.runOn(FEE_DAY);
    expect(await w.lateCharges(feeOnly.id)).toHaveLength(1);
    expect(await w.lateCharges(duesPaid.id)).toEqual([]);
  });

  it("Confirm a late fee is paid by a payment recorded against it, which leaves the dues and other charges alone, and is refused beyond what's left on it", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id);
    await w.on();
    const late = { kind: "late-fee", termId: w.term.id };
    w.clock.pinClock(new Date("2027-03-10T20:00:00Z"));
    // Before the member has a late fee there is nothing to pay.
    expect(
      (
        await w.actions.recordPayment(w.db, w.actor, {
          memberId: jordan.id,
          charge: late,
          amount: "5.00",
          paidOn: "2027-03-10",
        })
      ).ok,
    ).toBe(false);
    await w.runOn(FEE_DAY);
    expect((await w.pay(jordan.id, "4.00", "2027-03-27", late)).ok).toBe(true);
    const over = await w.actions.recordPayment(w.db, w.actor, {
      memberId: jordan.id,
      charge: late,
      amount: "6.01",
      paidOn: "2027-03-27",
    });
    expect(over).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        amount: ["Late fee has $6.00 left. Enter $6.00 or less."],
      },
    });
    const a = await w.account(jordan.id);
    expect(a.charges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "dues", paidCents: 0 }),
        expect.objectContaining({ kind: "late-fee", paidCents: 400 }),
      ]),
    );
    expect(a.payments).toEqual([
      expect.objectContaining({
        amountCents: 400,
        charge: { kind: "late-fee", id: w.term.id, name: "Late fee" },
      }),
    ]);
    expect(a.owedCents).toBe(9100);
  });
});

/** Deletes a member's account through the action, as someone who may. */
async function erase(w: Awaited<ReturnType<typeof world>>, memberId: string) {
  process.env.BETTER_AUTH_SECRET ??= "test-secret-0123456789-abcdefghijklmnop";
  process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
  const eraser = await w.grantedOnly("delete-an-account", "change-permissions");
  await w.db
    .insert(w.s.featureSwitches)
    .values({ name: "remove-members", state: "everyone" })
    .onConflictDoNothing();
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const members = await load("@root/server/actions/members.ts");
  const r = await members.deleteAccount(
    w.db,
    { memberId: eraser.id },
    { memberId },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

describe("Late fees after an account is deleted", () => {
  it("Confirm the daily late fee work adds nothing for a member whose account was deleted, while another who hasn't paid gets one", async () => {
    const w = await world();
    const deleted = await w.member(w.actives.id);
    const late = await w.member(w.actives.id);
    await w.on();
    await erase(w, deleted.id);

    await w.runOn(FEE_DAY);
    expect(await w.lateCharges(deleted.id)).toEqual([]);
    expect((await w.account(deleted.id)).owedCents).toBe(8500);
    expect(await w.lateCharges(late.id)).toHaveLength(1);
  });
});
