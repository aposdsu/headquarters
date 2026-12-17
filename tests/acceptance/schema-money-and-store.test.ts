// The dues, budget and store tables and columns, checked by what the database
// refuses and what it does when a parent row is deleted. Vitest integration
// tests (PGlite), one fresh database each.
import { beforeEach, describe, expect, it } from "vitest";
import {
  CHECK,
  FOREIGN_KEY,
  NOT_NULL,
  UNIQUE,
  code,
  count,
  expectOnDelete,
  freshDb,
  insert,
  make,
  raw,
  tryInsert,
  unique,
  type Client,
} from "./schema-helpers.ts";

let c: Client;
beforeEach(async () => {
  c = await freshDb();
});

describe("Dues amounts", () => {
  async function amount(cents: number) {
    const term = await make.term(c);
    await insert(c, "dues_terms", { term_id: term, due_on: "2100-02-01" });
    return {
      term_id: term,
      account_type_id: await make.accountType(c),
      cents,
    };
  }

  it("Confirm an account type's dues can be $0", async () => {
    expect(await tryInsert(c, "dues_amounts", await amount(0))).toBeNull();
    expect(await tryInsert(c, "dues_amounts", await amount(8500))).toBeNull();
  });

  it("Confirm dues can't be negative", async () => {
    expect(await tryInsert(c, "dues_amounts", await amount(-1))).toBe(CHECK);
  });
});

describe("Payments for one charge", () => {
  // A member who owes a term's dues, a fee and a late fee.
  async function owing() {
    const term = await make.term(c);
    await insert(c, "dues_terms", { term_id: term, due_on: "2100-02-01" });
    const member = await make.member(c);
    const fee = await insert(c, "fees", {
      id: raw("gen_random_uuid()"),
      term_id: term,
      name: unique("Fee"),
    });
    await insert(c, "member_fees", {
      fee_id: fee.id,
      member_id: member,
      cents: 500,
    });
    await insert(c, "late_fees", {
      member_id: member,
      term_id: term,
      cents: 300,
      due_on: "2100-03-01",
      unpaid_by: "2100-02-15",
    });
    return { term, member, fee: fee.id as string };
  }
  function payment(memberId: string, extra: Record<string, unknown> = {}) {
    return {
      id: raw("gen_random_uuid()"),
      member_id: memberId,
      cents: 1000,
      paid_on: "2100-02-02",
      ...extra,
    };
  }
  const paymentRow = (id: unknown) => ({
    table: "dues_payments",
    where: "id = $1",
    params: [id],
  });

  it("Confirm a payment with no charge is still accepted", async () => {
    const { member } = await owing();
    const row = await insert(c, "dues_payments", payment(member));
    expect(row.dues_term_id).toBeNull();
    expect(row.fee_id).toBeNull();
    expect(row.late_fee_term_id).toBeNull();
  });

  it("Confirm a payment can be for a term's dues, a fee or a late fee the member has", async () => {
    const { term, member, fee } = await owing();
    for (const charge of [
      { dues_term_id: term },
      { fee_id: fee },
      { late_fee_term_id: term },
    ]) {
      expect(
        await tryInsert(c, "dues_payments", payment(member, charge)),
      ).toBeNull();
    }
  });

  it("Confirm a payment can't be for a term that has no dues", async () => {
    const { member } = await owing();
    expect(
      await tryInsert(
        c,
        "dues_payments",
        payment(member, { dues_term_id: await make.term(c) }),
      ),
    ).toBe(FOREIGN_KEY);
  });

  it("Confirm a payment can't be for a fee the member doesn't owe, even if another member does", async () => {
    const { fee } = await owing();
    const other = await make.member(c);
    expect(
      await tryInsert(c, "dues_payments", payment(other, { fee_id: fee })),
    ).toBe(FOREIGN_KEY);
  });

  it("Confirm a payment can't be for a late fee the member doesn't have", async () => {
    const { term } = await owing();
    const other = await make.member(c);
    expect(
      await tryInsert(
        c,
        "dues_payments",
        payment(other, { late_fee_term_id: term }),
      ),
    ).toBe(FOREIGN_KEY);
  });

  it("Confirm a payment can't be for two charges at once", async () => {
    const { term, member, fee } = await owing();
    for (const charges of [
      { dues_term_id: term, fee_id: fee },
      { dues_term_id: term, late_fee_term_id: term },
      { fee_id: fee, late_fee_term_id: term },
      { dues_term_id: term, fee_id: fee, late_fee_term_id: term },
    ]) {
      expect(
        await tryInsert(c, "dues_payments", payment(member, charges)),
      ).toBe(CHECK);
    }
  });

  it("Confirm a charge can be paid in several parts", async () => {
    const { term, member } = await owing();
    for (let part = 0; part < 3; part++) {
      expect(
        await tryInsert(
          c,
          "dues_payments",
          payment(member, { dues_term_id: term, cents: 100 }),
        ),
      ).toBeNull();
    }
  });

  it("Confirm a fee, late fee or term's dues can't be removed while a payment is for it", async () => {
    const { term, member, fee } = await owing();
    const cases: [string, string, unknown[], Record<string, unknown>][] = [
      [
        "member_fees",
        "fee_id = $1 and member_id = $2",
        [fee, member],
        { fee_id: fee },
      ],
      [
        "late_fees",
        "member_id = $1 and term_id = $2",
        [member, term],
        { late_fee_term_id: term },
      ],
      ["dues_terms", "term_id = $1", [term], { dues_term_id: term }],
    ];
    for (const [table, where, params, charge] of cases) {
      const row = await insert(c, "dues_payments", payment(member, charge));
      await expectOnDelete(c, "restrict", {
        parent: { table, where, params },
        child: paymentRow(row.id),
      });
    }
  });

  it("Confirm deleting a member removes their payments, fees and late fees together", async () => {
    const { term, member, fee } = await owing();
    await insert(c, "dues_payments", payment(member, { fee_id: fee }));
    await insert(
      c,
      "dues_payments",
      payment(member, { late_fee_term_id: term }),
    );
    expect(
      await code(c, "delete from members where id = $1", [member]),
    ).toBeNull();
    for (const table of ["dues_payments", "member_fees", "late_fees"]) {
      expect(await count(c, table, "member_id = $1", [member])).toBe(0);
    }
  });
});

describe("Budgets", () => {
  async function budget(extra: Record<string, unknown> = {}) {
    return {
      term_id: await make.term(c),
      group_id: await make.group(c),
      name: unique("Budget"),
      cents: 50000,
      ...extra,
    };
  }

  it("Confirm a new budget lets its holders see it and keeps it from the executive board", async () => {
    const row = await insert(c, "budgets", await budget());
    expect(row.holders_can_see).toBe(true);
    expect(row.exec_board_can_see).toBe(false);
  });

  it("Confirm a budget belongs to exactly one of a group or a position", async () => {
    const term = await make.term(c);
    expect(
      await tryInsert(c, "budgets", {
        ...(await budget({ term_id: term })),
        position_id: await make.position(c),
      }),
    ).toBe(CHECK);
    expect(
      await tryInsert(c, "budgets", { ...(await budget()), group_id: null }),
    ).toBe(CHECK);
    expect(
      await tryInsert(
        c,
        "budgets",
        await budget({ group_id: null, position_id: await make.position(c) }),
      ),
    ).toBeNull();
  });

  it("Confirm a budget's amount is more than zero", async () => {
    for (const cents of [0, -5]) {
      expect(await tryInsert(c, "budgets", await budget({ cents }))).toBe(
        CHECK,
      );
    }
  });

  it("Confirm a budget must have a name", async () => {
    expect(await tryInsert(c, "budgets", await budget({ name: null }))).toBe(
      NOT_NULL,
    );
  });

  it("Confirm a group has one budget per term", async () => {
    const first = await budget();
    await insert(c, "budgets", first);
    expect(
      await tryInsert(c, "budgets", { ...first, name: unique("Other") }),
    ).toBe(UNIQUE);
    expect(
      await tryInsert(c, "budgets", {
        ...first,
        term_id: await make.term(c),
        name: unique("Other"),
      }),
    ).toBeNull();
  });

  it("Confirm a position has one budget per term", async () => {
    const first = await budget({
      group_id: null,
      position_id: await make.position(c),
    });
    await insert(c, "budgets", first);
    expect(
      await tryInsert(c, "budgets", { ...first, name: unique("Other") }),
    ).toBe(UNIQUE);
  });

  it("Confirm a term, group or position can't be deleted while a budget points at it", async () => {
    const byGroup = await budget();
    const g = await insert(c, "budgets", byGroup);
    const byPosition = await budget({
      group_id: null,
      position_id: await make.position(c),
    });
    const p = await insert(c, "budgets", byPosition);
    const cases: [string, unknown, string][] = [
      ["terms", byGroup.term_id, g.id],
      ["groups", byGroup.group_id, g.id],
      ["terms", byPosition.term_id, p.id],
      ["positions", p.position_id, p.id],
    ];
    for (const [table, parent, child] of cases) {
      await expectOnDelete(c, "restrict", {
        parent: { table, where: "id = $1", params: [parent] },
        child: { table: "budgets", where: "id = $1", params: [child] },
      });
    }
  });

  it("Confirm deleting who created a budget keeps it and empties who created it", async () => {
    const maker = await make.member(c);
    const row = await insert(
      c,
      "budgets",
      await budget({ created_by_member_id: maker }),
    );
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [maker] },
      child: {
        table: "budgets",
        where: "id = $1",
        params: [row.id],
        column: "created_by_member_id",
      },
    });
  });
});

describe("Who else sees a budget", () => {
  it("Confirm each row of who else sees a budget names exactly one of a group or a member", async () => {
    const budget = await make.budget(c);
    expect(await tryInsert(c, "budget_audiences", { budget_id: budget })).toBe(
      CHECK,
    );
    expect(
      await tryInsert(c, "budget_audiences", {
        budget_id: budget,
        group_id: await make.group(c),
        member_id: await make.member(c),
      }),
    ).toBe(CHECK);
    expect(
      await tryInsert(c, "budget_audiences", {
        budget_id: budget,
        group_id: await make.group(c),
      }),
    ).toBeNull();
    expect(
      await tryInsert(c, "budget_audiences", {
        budget_id: budget,
        member_id: await make.member(c),
      }),
    ).toBeNull();
  });

  it("Confirm deleting a budget or a member removes that audience row", async () => {
    const budget = await make.budget(c);
    const member = await make.member(c);
    await insert(c, "budget_audiences", {
      budget_id: budget,
      member_id: member,
    });
    const where = {
      table: "budget_audiences",
      where: "budget_id = $1 and member_id = $2",
      params: [budget, member],
    };
    await expectOnDelete(c, "cascade", {
      parent: { table: "members", where: "id = $1", params: [member] },
      child: where,
    });
    const other = await make.member(c);
    await insert(c, "budget_audiences", {
      budget_id: budget,
      member_id: other,
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "budgets", where: "id = $1", params: [budget] },
      child: { ...where, params: [budget, other] },
    });
  });

  it("Confirm a group can't be deleted while a budget is shown to it", async () => {
    const budget = await make.budget(c);
    const group = await make.group(c);
    await insert(c, "budget_audiences", { budget_id: budget, group_id: group });
    await expectOnDelete(c, "restrict", {
      parent: { table: "groups", where: "id = $1", params: [group] },
      child: {
        table: "budget_audiences",
        where: "budget_id = $1 and group_id = $2",
        params: [budget, group],
      },
    });
  });
});

describe("Ledger entries against a budget", () => {
  async function entry(extra: Record<string, unknown> = {}) {
    return insert(c, "ledger_entries", {
      direction: "out",
      cents: 2500,
      entered_on: "2100-03-01",
      category: "Supplies",
      note: "Paper",
      ...extra,
    });
  }

  it("Confirm an entry needn't be against a budget", async () => {
    expect((await entry()).budget_id).toBeNull();
  });

  it("Confirm a budget can't be deleted while an entry is against it", async () => {
    const budget = await make.budget(c);
    const row = await entry({ budget_id: budget });
    await expectOnDelete(c, "restrict", {
      parent: { table: "budgets", where: "id = $1", params: [budget] },
      child: { table: "ledger_entries", where: "id = $1", params: [row.id] },
    });
  });

  it("Confirm an entry can't name a budget that doesn't exist", async () => {
    expect(
      await code(
        c,
        `insert into ledger_entries (direction, cents, entered_on, category, note, budget_id)
         values ('out', 100, '2100-03-01', 'Supplies', 'x', gen_random_uuid())`,
      ),
    ).toBe("23503");
  });
});

describe("Store items and sizes", () => {
  async function item(extra: Record<string, unknown> = {}) {
    return {
      id: raw("gen_random_uuid()"),
      name: unique("Hoodie"),
      description: "Warm",
      hidden: false,
      created_at: raw("now()"),
      ...extra,
    };
  }
  async function size(itemId: string, extra: Record<string, unknown> = {}) {
    return {
      id: raw("gen_random_uuid()"),
      item_id: itemId,
      size: "M",
      price_cents: 3500,
      position: 0,
      ...extra,
    };
  }

  it("Confirm a store item is shown unless it is hidden", async () => {
    const row = await insert(c, "store_items", {
      id: raw("gen_random_uuid()"),
      name: unique("Hoodie"),
      description: "Warm",
      created_at: raw("now()"),
    });
    expect(row.hidden).toBe(false);
  });

  it("Confirm deleting an item's photo keeps the item and empties its photo", async () => {
    const photo = await make.storedFile(c, "store-photo");
    const row = await insert(
      c,
      "store_items",
      await item({ photo_file_id: photo }),
    );
    await expectOnDelete(c, "set null", {
      parent: { table: "stored_files", where: "id = $1", params: [photo] },
      child: {
        table: "store_items",
        where: "id = $1",
        params: [row.id],
        column: "photo_file_id",
      },
    });
  });

  it("Confirm a size costs more than zero", async () => {
    const storeItem = await insert(c, "store_items", await item());
    for (const price_cents of [0, -100]) {
      expect(
        await tryInsert(
          c,
          "store_item_sizes",
          await size(storeItem.id, { price_cents }),
        ),
      ).toBe(CHECK);
    }
  });

  it("Confirm an item has each size once, and one-size items use an empty size", async () => {
    const storeItem = await insert(c, "store_items", await item());
    await insert(c, "store_item_sizes", await size(storeItem.id));
    expect(
      await tryInsert(c, "store_item_sizes", await size(storeItem.id)),
    ).toBe(UNIQUE);
    expect(
      await tryInsert(
        c,
        "store_item_sizes",
        await size(storeItem.id, { size: "L" }),
      ),
    ).toBeNull();
    const oneSize = await insert(c, "store_items", await item());
    expect(
      await tryInsert(
        c,
        "store_item_sizes",
        await size(oneSize.id, { size: "" }),
      ),
    ).toBeNull();
  });

  it("Confirm deleting an item deletes its sizes", async () => {
    const storeItem = await insert(c, "store_items", await item());
    const s = await insert(c, "store_item_sizes", await size(storeItem.id));
    await expectOnDelete(c, "cascade", {
      parent: {
        table: "store_items",
        where: "id = $1",
        params: [storeItem.id],
      },
      child: { table: "store_item_sizes", where: "id = $1", params: [s.id] },
    });
  });
});

describe("Store orders", () => {
  async function order(extra: Record<string, unknown> = {}) {
    const item = await insert(c, "store_items", {
      id: raw("gen_random_uuid()"),
      name: unique("Hoodie"),
      description: "Warm",
      created_at: raw("now()"),
    });
    return {
      id: raw("gen_random_uuid()"),
      member_id: await make.member(c),
      item_id: item.id,
      item_name: "Hoodie",
      size: "M",
      quantity: 2,
      total_cents: 7000,
      status: "not-paid",
      ordered_at: raw("now()"),
      ...extra,
    };
  }

  it("Confirm order numbers start at 1001 and count up", async () => {
    const first = await insert(c, "store_orders", await order());
    const second = await insert(c, "store_orders", await order());
    expect(first.number).toBe(1001);
    expect(second.number).toBe(1002);
  });

  it("Confirm two orders can't share a number", async () => {
    await insert(c, "store_orders", await order());
    const values = await order();
    expect(
      await code(
        c,
        `insert into store_orders (id, number, member_id, item_id, item_name, size, quantity, total_cents, status, ordered_at)
         overriding system value
         values (gen_random_uuid(), 1001, $1, $2, 'Hoodie', 'M', 1, 100, 'not-paid', now())`,
        [values.member_id, values.item_id],
      ),
    ).toBe(UNIQUE);
  });

  it("Confirm an order is not-paid, paid or picked-up", async () => {
    for (const status of ["not-paid", "paid", "picked-up"]) {
      expect(
        await tryInsert(c, "store_orders", await order({ status })),
      ).toBeNull();
    }
    expect(
      await tryInsert(c, "store_orders", await order({ status: "lost" })),
    ).toBe(CHECK);
  });

  it("Confirm an order has a quantity and a total above zero", async () => {
    for (const extra of [
      { quantity: 0 },
      { quantity: -1 },
      { total_cents: 0 },
      { total_cents: -100 },
    ]) {
      expect(await tryInsert(c, "store_orders", await order(extra))).toBe(
        CHECK,
      );
    }
  });

  it("Confirm deleting a member deletes their orders", async () => {
    const values = await order();
    const row = await insert(c, "store_orders", values);
    await expectOnDelete(c, "cascade", {
      parent: {
        table: "members",
        where: "id = $1",
        params: [values.member_id],
      },
      child: { table: "store_orders", where: "id = $1", params: [row.id] },
    });
  });

  it("Confirm an item with orders can't be deleted", async () => {
    const values = await order();
    const row = await insert(c, "store_orders", values);
    await expectOnDelete(c, "restrict", {
      parent: {
        table: "store_items",
        where: "id = $1",
        params: [values.item_id],
      },
      child: { table: "store_orders", where: "id = $1", params: [row.id] },
    });
  });
});
