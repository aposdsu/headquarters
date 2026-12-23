// Acceptance tests for the chapter store, server side.
// Vitest + PGlite. The screens are in store.spec.ts (Playwright); with the
// switch off the pages are in store.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts   a "store" entry; featureForPath says "store" for /store, /store/{id}
//                             and /store/orders/{id}
//   server/actions/store.ts   (permission "manage-the-store", its own permission, never part of
//                             "manage-dues-and-fees"; feature switch "store"). Money is text ("35", "35.00") read as
//                             dollars and cents, kept as whole cents.
//     createStoreItem(db, actor, { name, description?, hidden?, sizes: [{ size, price }] }) -> data { id }
//         a one-size item is a single entry with size "". Needs a name and at least one price.
//     placeOrder(db, actor, { itemId, size, quantity }) -> data { id, number }
//         any signed-in member; the order starts unpaid; the item's price for that size is read from the
//         item, never from the caller. Refused with { ok: false, error: "invalid-input", fieldErrors }
//         for a size the item doesn't have (under "size") and for a quantity below 1 (under "quantity").
//         Ordering a hidden item answers not-found.
//     markOrderPaid(db, actor, { orderId }), markOrderPickedUp(db, actor, { orderId })
//         store managers only. Paid only from unpaid, picked up only from paid.
//     cancelOrder(db, actor, { id })   named "store.cancel-order"
//         any signed-in member for their own order, or a store manager for anyone's, only while the order
//         is "not-paid"; it deletes the order row. Someone else's order without the permission answers
//         not-found; a paid or picked-up order answers { ok: false, error: "invalid-input" } with the
//         message under fieldErrors[""] (the whole-input key).
//     Items are always open and unlimited: no stock count, no closing date, any quantity up to 20.
//   server/store.ts           reads, amounts in whole cents
//     listStoreItems(db, actor) -> [{ id, name, hidden, sizes: [{ size, priceCents }] }], hidden items
//         only for the Treasurer
//     listOrders(db, actor, { status?: "not-paid" | "paid" | "picked-up" })
//         -> [{ id, number, memberId, itemName, size, quantity, totalCents, status }], Treasurer only,
//            newest first
//     listMyOrders(db, actor) -> the same shape, the signed-in member's own
//   Marking an order paid sends the member one notification of kind "store-order-paid"
//   (key made from the order, so marking twice sends one).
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
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { eq } = await load("drizzle-orm");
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
  const member = async () => {
    n += 1;
    return insert(s.members, {
      firstName: "Jordan",
      lastName: `Lee${n}`,
      email: `m${n}@example.test`,
    });
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions)
      await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  await insert(s.featureSwitches, { name: "store", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const actions = await load("@root/server/actions/store.ts");
  const reads = await load("@root/server/store.ts");
  const treasurer = await grantedOnly("manage-the-store");
  const actor = { memberId: treasurer.id };
  const hoodie = async (extra: Record<string, unknown> = {}) => {
    const r = await actions.createStoreItem(db, actor, {
      name: "Chapter hoodie",
      sizes: [
        { size: "M", price: "35.00" },
        { size: "XL", price: "40" },
      ],
      ...extra,
    });
    if (!r.ok) throw new Error(`createStoreItem: ${JSON.stringify(r)}`);
    return r.data.id as string;
  };
  const order = async (
    memberId: string,
    itemId: string,
    size = "M",
    quantity = 1,
  ) => {
    const r = await actions.placeOrder(
      db,
      { memberId },
      { itemId, size, quantity },
    );
    if (!r.ok) throw new Error(`placeOrder: ${JSON.stringify(r)}`);
    return r.data as { id: string; number: number };
  };
  const paidNotes = async (memberId: string) =>
    (
      await db
        .select()
        .from(s.notifications)
        .where(eq(s.notifications.memberId, memberId))
    )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((x: any) => x.kind === "store-order-paid") as any[];
  return {
    ...t,
    s,
    term,
    member,
    grantedOnly,
    actions,
    reads,
    actor,
    treasurer,
    hoodie,
    order,
    paidNotes,
    eq,
  };
}

describe("Adding items", () => {
  it("Confirm the Treasurer adds an item with a price for each size and members then see it in the store", async () => {
    const w = await world();
    const id = await w.hoodie({ description: "Heavyweight, navy." });
    const m = await w.member();
    const items = await w.reads.listStoreItems(w.db, { memberId: m.id });
    expect(items).toEqual([
      expect.objectContaining({
        id,
        name: "Chapter hoodie",
        hidden: false,
        sizes: [
          { size: "M", priceCents: 3500 },
          { size: "XL", priceCents: 4000 },
        ],
      }),
    ]);
  });

  it("Confirm an item with no name or no price is refused, and a one-size item takes a single price", async () => {
    const w = await world();
    for (const bad of [
      { name: "", sizes: [{ size: "M", price: "5.00" }] },
      { name: "Sticker", sizes: [] },
      { name: "Sticker", sizes: [{ size: "", price: "abc" }] },
    ]) {
      const r = await w.actions.createStoreItem(w.db, w.actor, bad);
      expect(r.error).toBe("invalid-input");
    }
    const ok = await w.actions.createStoreItem(w.db, w.actor, {
      name: "Sticker",
      sizes: [{ size: "", price: "3" }],
    });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    const items = await w.reads.listStoreItems(w.db, w.actor);
    expect(items).toHaveLength(1);
    expect(items[0].sizes).toEqual([{ size: "", priceCents: 300 }]);
  });

  it("Confirm a hidden item shows to the Treasurer but not to other members, and can't be ordered", async () => {
    const w = await world();
    const id = await w.hoodie({ hidden: true });
    const m = await w.member();
    expect(await w.reads.listStoreItems(w.db, { memberId: m.id })).toEqual([]);
    const seen = await w.reads.listStoreItems(w.db, w.actor);
    expect(seen[0]).toEqual(expect.objectContaining({ id, hidden: true }));
    const r = await w.actions.placeOrder(
      w.db,
      { memberId: m.id },
      { itemId: id, size: "M", quantity: 1 },
    );
    expect(r.error).toBe("not-found");
  });

  it("Confirm only the Treasurer may add or change items or mark orders, and nobody signed out may", async () => {
    const w = await world();
    const id = await w.hoodie();
    const m = await w.member();
    const o = await w.order(m.id, id);
    const plain = await w.member();
    const ledgerOnly = await w.grantedOnly("manage-the-ledger");
    const duesOnly = await w.grantedOnly("manage-dues-and-fees");
    const before = await w.reads.listStoreItems(w.db, w.actor);
    for (const who of [
      { memberId: plain.id },
      { memberId: m.id },
      { memberId: duesOnly.id },
    ]) {
      expect(
        await w.actions.createStoreItem(w.db, who, {
          name: "Sneaky",
          sizes: [{ size: "", price: "1" }],
        }),
      ).toEqual({ ok: false, error: "forbidden" });
      expect(
        await w.actions.updateStoreItem(w.db, who, {
          itemId: id,
          name: "Sneaky",
          sizes: [{ size: "", price: "1" }],
        }),
      ).toEqual({ ok: false, error: "forbidden" });
      expect(
        await w.actions.markOrderPaid(w.db, who, { orderId: o.id }),
      ).toEqual({ ok: false, error: "forbidden" });
    }
    expect(
      (await w.actions.markOrderPaid(w.db, null, { orderId: o.id })).error,
    ).toBe("not-signed-in");
    expect(await w.reads.listOrders(w.db, { memberId: plain.id }, {})).toEqual(
      [],
    );
    expect(
      await w.reads.listOrders(w.db, { memberId: duesOnly.id }, {}),
    ).toEqual([]);
    // a ledger officer is not a store manager
    expect(
      (
        await w.actions.markOrderPaid(
          w.db,
          { memberId: ledgerOnly.id },
          { orderId: o.id },
        )
      ).error,
    ).toBe("forbidden");
    const [still] = await w.reads.listOrders(w.db, w.actor, {});
    expect(still.status).toBe("not-paid");
    expect(await w.reads.listStoreItems(w.db, w.actor)).toEqual(before);
  });
});

describe("Manage the store and Manage dues and fees are separate", () => {
  it("Confirm someone with Manage the store but not Manage dues and fees runs the store and sees no member's dues", async () => {
    const w = await world();
    const storeOnly = await w.grantedOnly("manage-the-store");
    const who = { memberId: storeOnly.id };
    const made = await w.actions.createStoreItem(w.db, who, {
      name: "Mug",
      sizes: [{ size: "", price: "9" }],
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const m = await w.member();
    const o = await w.order(m.id, made.data.id, "");
    expect(
      (await w.actions.markOrderPaid(w.db, who, { orderId: o.id })).ok,
    ).toBe(true);
    const rows = await w.reads.listOrders(w.db, who, {});
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).filter((k) => /dues|owe/i.test(k))).toEqual([]);
    // dues actions stay closed to them
    const { setDues } = await load("@root/server/actions/dues.ts");
    expect(
      await setDues(w.db, who, {
        termId: w.term.id,
        dueOn: "2027-02-20",
        amounts: [],
      }),
    ).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("Cancelling an order", () => {
  const rowCount = async (w: Awaited<ReturnType<typeof world>>) =>
    (await w.db.select().from(w.s.storeOrders)).length;

  it("Confirm a member cancels their own unpaid order and it is deleted", async () => {
    const w = await world();
    const id = await w.hoodie();
    const m = await w.member();
    const keep = await w.order(m.id, id);
    const o = await w.order(m.id, id, "XL");
    const r = await w.actions.cancelOrder(
      w.db,
      { memberId: m.id },
      { id: o.id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const mine = await w.reads.listMyOrders(w.db, { memberId: m.id });
    expect(mine.map((x: { id: string }) => x.id)).toEqual([keep.id]);
    expect(await rowCount(w)).toBe(1);
  });

  it("Confirm someone with Manage the store cancels anyone's unpaid order", async () => {
    const w = await world();
    const id = await w.hoodie();
    const m = await w.member();
    const o = await w.order(m.id, id);
    const r = await w.actions.cancelOrder(w.db, w.actor, { id: o.id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await rowCount(w)).toBe(0);
  });

  it("Confirm someone else's order can't be cancelled without Manage the store, even with Manage dues and fees", async () => {
    const w = await world();
    const id = await w.hoodie();
    const m = await w.member();
    const o = await w.order(m.id, id);
    const other = await w.member();
    const duesOnly = await w.grantedOnly("manage-dues-and-fees");
    for (const who of [{ memberId: other.id }, { memberId: duesOnly.id }]) {
      const r = await w.actions.cancelOrder(w.db, who, { id: o.id });
      expect(r.error).toBe("not-found");
    }
    expect((await w.actions.cancelOrder(w.db, null, { id: o.id })).error).toBe(
      "not-signed-in",
    );
    expect(await rowCount(w)).toBe(1);
  });

  it("Confirm a paid or picked-up order can't be cancelled by the member or a store manager, and stays", async () => {
    const w = await world();
    const id = await w.hoodie();
    const m = await w.member();
    const o = await w.order(m.id, id);
    await w.actions.markOrderPaid(w.db, w.actor, { orderId: o.id });
    for (const stage of ["paid", "picked-up"]) {
      if (stage === "picked-up")
        await w.actions.markOrderPickedUp(w.db, w.actor, { orderId: o.id });
      for (const who of [{ memberId: m.id }, w.actor]) {
        const r = await w.actions.cancelOrder(w.db, who, { id: o.id });
        expect(r.ok).toBe(false);
        expect(r.error).toBe("invalid-input");
        expect(r.fieldErrors?.[""], stage).toBeDefined();
        expect(r.fieldErrors[""].length).toBeGreaterThan(0);
      }
      const [row] = await w.reads.listMyOrders(w.db, { memberId: m.id });
      expect(row.status).toBe(stage);
    }
    expect(await rowCount(w)).toBe(1);
  });
});

describe("Ordering", () => {
  it("Confirm a member's order is saved unpaid at the item's price for that size, times the quantity, with an order number", async () => {
    const w = await world();
    const id = await w.hoodie();
    const m = await w.member();
    const o = await w.order(m.id, id, "XL", 2);
    expect(Number.isInteger(o.number)).toBe(true);
    const mine = await w.reads.listMyOrders(w.db, { memberId: m.id });
    expect(mine).toEqual([
      expect.objectContaining({
        id: o.id,
        number: o.number,
        itemName: "Chapter hoodie",
        size: "XL",
        quantity: 2,
        totalCents: 8000,
        status: "not-paid",
      }),
    ]);
    const second = await w.order(m.id, id, "M");
    expect(second.number).not.toBe(o.number);
  });

  it("Confirm items are always open and unlimited: any quantity up to 20 can be ordered, with no stock or closing date", async () => {
    const w = await world();
    const id = await w.hoodie();
    const m = await w.member();
    const o = await w.order(m.id, id, "M", 20);
    const [mine] = await w.reads.listMyOrders(w.db, { memberId: m.id });
    expect(mine).toEqual(
      expect.objectContaining({ id: o.id, quantity: 20, totalCents: 70000 }),
    );
    await w.order(m.id, id, "M", 20);
    const [item] = await w.reads.listStoreItems(w.db, { memberId: m.id });
    expect(
      Object.keys(item).filter((k) => /stock|limit|close/i.test(k)),
    ).toEqual([]);
  });

  it("Confirm no payment is recorded by ordering: it records no dues payment and adds no fee", async () => {
    const w = await world();
    const id = await w.hoodie();
    const m = await w.member();
    await w.order(m.id, id);
    expect(await w.db.select().from(w.s.duesPayments)).toEqual([]);
    expect(await w.db.select().from(w.s.memberFees)).toEqual([]);
  });

  it("Confirm a size the item doesn't have, or a quantity below one, is refused and nothing is saved", async () => {
    const w = await world();
    const id = await w.hoodie();
    const m = await w.member();
    const who = { memberId: m.id };
    const wrongSize = await w.actions.placeOrder(w.db, who, {
      itemId: id,
      size: "XXS",
      quantity: 1,
    });
    expect(wrongSize.error).toBe("invalid-input");
    expect(wrongSize.fieldErrors).toHaveProperty("size");
    const noQuantity = await w.actions.placeOrder(w.db, who, {
      itemId: id,
      size: "M",
      quantity: 0,
    });
    expect(noQuantity.error).toBe("invalid-input");
    expect(noQuantity.fieldErrors).toHaveProperty("quantity");
    expect(await w.reads.listMyOrders(w.db, who)).toEqual([]);
  });
});

describe("Marking orders", () => {
  it("Confirm marking an order paid notifies the member once, and the order is then paid", async () => {
    const w = await world();
    const id = await w.hoodie();
    const m = await w.member();
    const o = await w.order(m.id, id);
    expect(await w.paidNotes(m.id)).toEqual([]);
    const r = await w.actions.markOrderPaid(w.db, w.actor, { orderId: o.id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const notes = await w.paidNotes(m.id);
    expect(notes).toHaveLength(1);
    expect(notes[0].href).toContain(o.id);
    const [mine] = await w.reads.listMyOrders(w.db, { memberId: m.id });
    expect(mine.status).toBe("paid");
    await w.actions.markOrderPaid(w.db, w.actor, { orderId: o.id });
    expect(await w.paidNotes(m.id)).toHaveLength(1);
  });

  it("Confirm the Treasurer's orders list shows who ordered what and whether it is paid, and an order can be marked picked up only after it is paid", async () => {
    const w = await world();
    const id = await w.hoodie();
    const a = await w.member();
    const b = await w.member();
    const oa = await w.order(a.id, id, "M");
    const ob = await w.order(b.id, id, "XL", 3);
    const early = await w.actions.markOrderPickedUp(w.db, w.actor, {
      orderId: oa.id,
    });
    expect(early.ok).toBe(false);
    await w.actions.markOrderPaid(w.db, w.actor, { orderId: oa.id });
    const r = await w.actions.markOrderPickedUp(w.db, w.actor, {
      orderId: oa.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const all = await w.reads.listOrders(w.db, w.actor, {});
    expect(all).toEqual([
      expect.objectContaining({
        id: ob.id,
        memberId: b.id,
        itemName: "Chapter hoodie",
        size: "XL",
        quantity: 3,
        totalCents: 12000,
        status: "not-paid",
      }),
      expect.objectContaining({
        id: oa.id,
        memberId: a.id,
        size: "M",
        totalCents: 3500,
        status: "picked-up",
      }),
    ]);
    const unpaid = await w.reads.listOrders(w.db, w.actor, {
      status: "not-paid",
    });
    expect(unpaid.map((x: { id: string }) => x.id)).toEqual([ob.id]);
  });
});

describe("The store switch", () => {
  it("Confirm the store switch covers /store, an item and an order page, and every action and read answers not found while it is off, even for an admin, and nothing changes", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    for (const path of [
      "/store",
      "/store/5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11",
      "/store/orders/5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11",
    ]) {
      expect(featureForPath(path), path).toBe("store");
    }

    const w = await world();
    const id = await w.hoodie();
    const m = await w.member();
    const o = await w.order(m.id, id);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(w.eq(w.s.featureSwitches.name, "store"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    for (const who of [{ memberId: admin.id }, w.actor]) {
      for (const r of [
        await w.actions.createStoreItem(w.db, who, {
          name: "Nope",
          sizes: [{ size: "", price: "1" }],
        }),
        await w.actions.placeOrder(
          w.db,
          { memberId: m.id },
          { itemId: id, size: "M", quantity: 1 },
        ),
        await w.actions.markOrderPaid(w.db, who, { orderId: o.id }),
        await w.actions.markOrderPickedUp(w.db, who, { orderId: o.id }),
        await w.actions.cancelOrder(w.db, who, { id: o.id }),
        await w.actions.cancelOrder(w.db, { memberId: m.id }, { id: o.id }),
      ]) {
        expect(r.error).toBe("not-found");
      }
    }
    expect(await w.paidNotes(m.id)).toEqual([]);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "everyone" })
      .where(w.eq(w.s.featureSwitches.name, "store"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const [kept] = await w.reads.listOrders(w.db, w.actor, {});
    expect(kept.status).toBe("not-paid");
    expect(await w.reads.listStoreItems(w.db, w.actor)).toHaveLength(1);
  });
});

describe("Whether an item has orders", () => {
  it("Confirm only the item that was ordered reads as having orders, on its own and in the list, until the order is cancelled", async () => {
    const w = await world();
    const ordered = await w.hoodie({ name: "Ordered hoodie" });
    const untouched = await w.hoodie({ name: "Untouched hoodie" });
    const m = await w.member();
    const { id } = await w.order(m.id, ordered);
    const read = async () => {
      const list = await w.reads.listStoreItems(w.db, w.actor);
      const one = async (itemId: string) =>
        (await w.reads.getStoreItem(w.db, w.actor, itemId)).hasOrders;
      return {
        list: Object.fromEntries(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          list.map((i: any) => [i.id, i.hasOrders]),
        ),
        ordered: await one(ordered),
        untouched: await one(untouched),
      };
    };
    expect(await read()).toEqual({
      list: { [ordered]: true, [untouched]: false },
      ordered: true,
      untouched: false,
    });
    const cancelled = await w.actions.cancelOrder(
      w.db,
      { memberId: m.id },
      { id },
    );
    expect(cancelled.ok, JSON.stringify(cancelled)).toBe(true);
    expect(await read()).toEqual({
      list: { [ordered]: false, [untouched]: false },
      ordered: false,
      untouched: false,
    });
  });
});
