// Acceptance tests for the ledger, server side. Vitest + PGlite. The screens
// are in ledger.spec.ts (Playwright); with the switches off the pages are in
// ledger.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts   a "ledger" entry (its tab is on /money, so it has no path of its own)
//   server/permissions/list.ts  "manage-the-ledger" (already there); the CSV also needs "download-csvs"
//   server/actions/ledger.ts  (permission "manage-the-ledger", feature switch "ledger"; amounts are
//                              the text typed in the money field, read with lib/money.ts's readMoney,
//                              so a refusal has the same words under "amount" as in dues.ts)
//     addEntry(db, actor, { direction: "in" | "out", date: "YYYY-MM-DD", amount, category, note }) -> data { id }
//         `category` is a name; one HQ doesn't have yet is made ("New category...").
//         Refused as { ok: false, error: "invalid-input", fieldErrors } with
//           direction  "Choose money in or money out."
//           amount     the money messages ("Enter an amount, like 85.00." and so on)
//           note       something non-empty ("What it was for" is required)
//           date       something non-empty when it isn't a real date
//     editEntry(db, actor, { id, direction, date, amount, category, note })   same fields, same refusals
//     deleteEntry(db, actor, { id })
//     downloadLedger(db, actor, { from?, to?, category? }) -> data { fileName, csv }
//         needs "manage-the-ledger" and "download-csvs"; the file holds every entry the filters match
//         (not a page of them), named "ledger-<from>-to-<to>.csv". The columns are Date, In or out,
//         Amount, Category, Note, Recorded by (more columns may follow Category, such as Budget).
//         Date "YYYY-MM-DD", In or out "In" / "Out", Amount dollars and cents without a sign ("342.50"),
//         Recorded by "First Last". Cells go through server/csv.ts.
//     audit actions: "ledger.add-entry", "ledger.edit-entry", "ledger.delete-entry", "ledger.download",
//         one audit entry per call that works, none for one that is refused.
//   server/ledger.ts          reads, amounts in whole cents (integers)
//     listLedger(db, { from?, to?, category?, limit?, offset? }) -> {
//       entries: [{ id, direction: "in" | "out", amountCents, date, category, note, recordedById }],
//          newest date first, then newest recorded first, and in a steady order when both tie,
//          so no page repeats or skips one; `limit` and `offset` page them,
//       count, inCents, outCents, netCents   over every entry the filters match, not the page }
//       `from` and `to` are dates, both included; left out they are the current term's start and end.
//       `category` is a name; left out it's every category.
//     listCategories(db) -> string[]  Dues, Fundraising, Events, Food, Supplies, Travel, National fees,
//                                     Other, then any made since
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
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");

type Entry = {
  direction: "in" | "out";
  date: string;
  amount: string;
  category: string;
  note: string;
};

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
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
  let n = 0;
  const member = async (
    names: { firstName?: string; lastName?: string } = {},
  ) => {
    n += 1;
    return insert(s.members, {
      firstName: names.firstName ?? "Test",
      lastName: names.lastName ?? `Person${n}`,
      email: `person${n}@example.test`,
    });
  };
  const grantedOnly = async (
    names: { firstName?: string; lastName?: string },
    ...permissions: string[]
  ) => {
    const m = await member(names);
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
  await insert(s.featureSwitches, { name: "ledger", state: "everyone" });
  await insert(s.featureSwitches, { name: "dues", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const actions = await load("@root/server/actions/ledger.ts");
  const reads = await load("@root/server/ledger.ts");
  const treasurer = await grantedOnly(
    { firstName: "Jordan", lastName: "Reyes" },
    "manage-the-ledger",
    "download-csvs",
    "manage-dues-and-fees",
  );
  const actor = { memberId: treasurer.id };
  const add = (e: Partial<Entry> = {}) =>
    actions.addEntry(db, actor, {
      direction: "in",
      date: "2027-02-01",
      amount: "10.00",
      category: "Fundraising",
      note: "Bake sale",
      ...e,
    });
  const must = async (e: Partial<Entry>) => {
    const r = await add(e);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  const list = async (filters: object = {}) =>
    (await reads.listLedger(db, filters)) as {
      entries: {
        id: string;
        direction: string;
        amountCents: number;
        date: string;
        category: string;
        note: string;
        recordedById: string;
      }[];
      count: number;
      inCents: number;
      outCents: number;
      netCents: number;
    };
  const auditActions = async () =>
    (
      (await db.select().from(s.auditLog)) as {
        action: string;
        actorMemberId: string;
      }[]
    ).filter((a) => a.action.startsWith("ledger."));
  const download = async (
    who: { memberId: string } | null,
    filters: object = {},
  ) => actions.downloadLedger(db, who, filters);
  /** The downloaded file read the way a spreadsheet would. */
  const file = async (filters: object = {}) => {
    const r = await download(actor, filters);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const csv = r.data.csv as string;
    const parsed = Papa.parse<string[]>(csv.replace(/^﻿/, ""), {
      skipEmptyLines: true,
    });
    const [header, ...rows] = parsed.data;
    return {
      fileName: r.data.fileName as string,
      header: header!,
      rows: rows.map((cells) =>
        Object.fromEntries(header!.map((h, i) => [h, cells[i]!])),
      ) as Record<string, string>[],
    };
  };

  return {
    ...t,
    s,
    term,
    member,
    grantedOnly,
    treasurer,
    actor,
    actions,
    reads,
    add,
    must,
    list,
    auditActions,
    download,
    file,
  };
}

describe("Recording money in and out", () => {
  it("Confirm the Treasurer recording money in or out with a date, amount, category and note puts it in the ledger, once each, as whole cents", async () => {
    const w = await world();
    const inId = await w.must({
      direction: "in",
      date: "2027-02-03",
      amount: "342.50",
      category: "Fundraising",
      note: "Car wash",
    });
    const outId = await w.must({
      direction: "out",
      date: "2027-02-04",
      amount: "600",
      category: "Supplies",
      note: "Banners",
    });
    const { entries } = await w.list();
    expect(entries).toEqual([
      expect.objectContaining({
        id: outId,
        direction: "out",
        amountCents: 60000,
        date: "2027-02-04",
        category: "Supplies",
        note: "Banners",
        recordedById: w.treasurer.id,
      }),
      expect.objectContaining({
        id: inId,
        direction: "in",
        amountCents: 34250,
        date: "2027-02-03",
        category: "Fundraising",
        note: "Car wash",
        recordedById: w.treasurer.id,
      }),
    ]);
    expect((await w.auditActions()).map((a) => a.action)).toEqual([
      "ledger.add-entry",
      "ledger.add-entry",
    ]);
  });

  it("Confirm HQ starts with the chapter's categories, a new category is made by using it, and dues payments don't add entries by themselves", async () => {
    const w = await world();
    expect(await w.reads.listCategories(w.db)).toEqual(
      expect.arrayContaining([
        "Dues",
        "Fundraising",
        "Events",
        "Food",
        "Supplies",
        "Travel",
        "National fees",
        "Other",
      ]),
    );
    await w.must({ category: "Spring formal deposits" });
    expect(await w.reads.listCategories(w.db)).toContain(
      "Spring formal deposits",
    );
    expect((await w.list({ category: "Spring formal deposits" })).count).toBe(
      1,
    );

    const dues = await load("@root/server/actions/dues.ts");
    const type = (
      await w.db
        .insert(w.s.accountTypes)
        .values({ name: "Actives" })
        .returning()
    )[0];
    const payer = await w.member();
    await w.db.insert(w.s.memberAccountTypes).values({
      memberId: payer.id,
      termId: w.term.id,
      accountTypeId: type.id,
    });
    await dues.setDues(w.db, w.actor, {
      termId: w.term.id,
      dueOn: "2027-03-19",
      amounts: [{ accountTypeId: type.id, amount: "85.00" }],
    });
    const paid = await dues.recordPayment(w.db, w.actor, {
      memberId: payer.id,
      charge: { kind: "dues", termId: w.term.id },
      amount: "30.00",
      paidOn: "2027-02-10",
    });
    expect(paid.ok, JSON.stringify(paid)).toBe(true);
    expect((await w.list()).count).toBe(1);
  });

  it("Confirm an entry with no direction, a bad amount, no note or a bad date is refused with the words to fix it and nothing is recorded or audited", async () => {
    const w = await world();
    const refused = async (e: object, field: string, message?: string) => {
      const r = await w.add(e);
      expect(r, JSON.stringify(r)).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      const words = r.fieldErrors?.[field];
      expect(words?.length, field).toBeGreaterThan(0);
      if (message) expect(words).toEqual([message]);
    };
    await refused(
      { direction: undefined },
      "direction",
      "Choose money in or money out.",
    );
    await refused({ amount: "" }, "amount", "Enter an amount, like 85.00.");
    await refused(
      { amount: "abc" },
      "amount",
      "Enter dollars and cents, like 85.00.",
    );
    await refused(
      { amount: "19.999" },
      "amount",
      "Enter dollars and cents, like 85.00.",
    );
    await refused(
      { amount: "0" },
      "amount",
      "Enter an amount more than $0.00.",
    );
    await refused({ note: "   " }, "note");
    await refused({ date: "2027-02-30" }, "date");
    await refused({ date: "" }, "date");
    expect((await w.list()).count).toBe(0);
    expect(await w.auditActions()).toEqual([]);
  });

  it("Confirm amounts are whole cents, so entries that floating point adds wrongly total exactly", async () => {
    const w = await world();
    await w.must({ amount: "0.10" });
    await w.must({ amount: "0.20" });
    await w.must({ direction: "out", amount: "0.30" });
    const l = await w.list();
    expect(l.inCents).toBe(30);
    expect(l.outCents).toBe(30);
    expect(l.netCents).toBe(0);
    const { rows } = await w.db.$client.query(
      `select table_name, column_name from information_schema.columns
       where table_schema = 'public' and column_name ~* '(amount|cents|price)'
         and data_type in ('numeric', 'real', 'double precision', 'money')`,
    );
    expect(rows).toEqual([]);
  });
});

describe("Editing and deleting an entry", () => {
  it("Confirm editing changes the entry in place, deleting takes it off the ledger, each is audited once, and an unknown entry is not found", async () => {
    const w = await world();
    const id = await w.must({
      direction: "out",
      amount: "120.00",
      category: "Supplies",
      note: "Paper",
    });
    const edited = await w.actions.editEntry(w.db, w.actor, {
      id,
      direction: "in",
      date: "2027-02-09",
      amount: "125.50",
      category: "Events",
      note: "Ticket sales",
    });
    expect(edited.ok, JSON.stringify(edited)).toBe(true);
    expect((await w.list()).entries).toEqual([
      expect.objectContaining({
        id,
        direction: "in",
        amountCents: 12550,
        date: "2027-02-09",
        category: "Events",
        note: "Ticket sales",
      }),
    ]);

    const bad = await w.actions.editEntry(w.db, w.actor, {
      id,
      direction: "in",
      date: "2027-02-09",
      amount: "0",
      category: "Events",
      note: "x",
    });
    expect(bad).toMatchObject({ ok: false, error: "invalid-input" });
    expect((await w.list()).entries[0]!.amountCents).toBe(12550);

    expect((await w.actions.deleteEntry(w.db, w.actor, { id })).ok).toBe(true);
    const l = await w.list();
    expect(l.count).toBe(0);
    expect(l.netCents).toBe(0);
    expect((await w.actions.deleteEntry(w.db, w.actor, { id })).error).toBe(
      "not-found",
    );
    expect((await w.auditActions()).map((a) => a.action)).toEqual([
      "ledger.add-entry",
      "ledger.edit-entry",
      "ledger.delete-entry",
    ]);
  });
});

describe("Filtering and totals", () => {
  async function filled() {
    const w = await world();
    await w.must({
      direction: "in",
      date: "2027-01-25",
      amount: "100.00",
      category: "Fundraising",
      note: "Jan sale",
    });
    await w.must({
      direction: "out",
      date: "2027-02-01",
      amount: "30.00",
      category: "Supplies",
      note: "Feb paper",
    });
    await w.must({
      direction: "in",
      date: "2027-02-14",
      amount: "50.25",
      category: "Fundraising",
      note: "Feb sale",
    });
    await w.must({
      direction: "out",
      date: "2027-02-28",
      amount: "200.00",
      category: "Events",
      note: "Feb venue",
    });
    await w.must({
      direction: "in",
      date: "2027-03-05",
      amount: "10.00",
      category: "Other",
      note: "Mar gift",
    });
    await w.must({
      direction: "in",
      date: "2026-12-01",
      amount: "999.00",
      category: "Other",
      note: "Last term",
    });
    return w;
  }

  it("Confirm the totals and net follow the date range, both ends included", async () => {
    const w = await filled();
    const feb = await w.list({ from: "2027-02-01", to: "2027-02-28" });
    expect(feb.entries.map((e) => e.note)).toEqual([
      "Feb venue",
      "Feb sale",
      "Feb paper",
    ]);
    expect(feb).toMatchObject({
      count: 3,
      inCents: 5025,
      outCents: 23000,
      netCents: -17975,
    });
    const one = await w.list({ from: "2027-02-14", to: "2027-02-14" });
    expect(one.count).toBe(1);
  });

  it("Confirm the totals and net follow the category, and the category and dates together", async () => {
    const w = await filled();
    const fundraising = await w.list({ category: "Fundraising" });
    expect(fundraising).toMatchObject({
      count: 2,
      inCents: 15025,
      outCents: 0,
      netCents: 15025,
    });
    const both = await w.list({
      category: "Fundraising",
      from: "2027-02-01",
      to: "2027-02-28",
    });
    expect(both).toMatchObject({ count: 1, inCents: 5025, netCents: 5025 });
    const none = await w.list({ category: "Travel" });
    expect(none).toMatchObject({
      count: 0,
      inCents: 0,
      outCents: 0,
      netCents: 0,
      entries: [],
    });
  });

  it("Confirm with no dates the ledger shows the current term, and its totals leave out entries from other terms", async () => {
    const w = await filled();
    const l = await w.list();
    expect(l.entries.map((e) => e.note)).not.toContain("Last term");
    expect(l).toMatchObject({
      count: 5,
      inCents: 16025,
      outCents: 23000,
      netCents: -6975,
    });
  });

  it("Confirm a page of entries still reports totals and the count over everything the filters match", async () => {
    const w = await world();
    for (let i = 1; i <= 60; i++)
      await w.must({ amount: "1.00", note: `Entry ${i}` });
    const page = await w.list({ limit: 50 });
    expect(page.entries).toHaveLength(50);
    expect(page).toMatchObject({ count: 60, inCents: 6000, netCents: 6000 });
    const next = await w.list({ limit: 50, offset: 50 });
    expect(next.entries).toHaveLength(10);
  });
});

describe("Paging through entries that tie", () => {
  it("Confirm entries on the same day recorded at the same moment never repeat or go missing between pages", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    await w.db.insert(w.s.ledgerEntries).values(
      Array.from({ length: 120 }, (_, i) => ({
        direction: "in",
        cents: 100,
        enteredOn: "2027-02-10",
        category: "Other",
        note: `Tie ${i}`,
        recordedByMemberId: w.treasurer.id,
        recordedAt: PINNED,
      })),
    );
    const all = (await w.list()).entries.map((e) => e.id);
    expect(new Set(all).size).toBe(120);

    for (const limit of [25, 50]) {
      const seen: string[] = [];
      for (let offset = 0; offset < 120; offset += limit) {
        const ids = (await w.list({ limit, offset })).entries.map((e) => e.id);
        seen.push(...ids);
        // A change to an entry already read moves it where it's stored.
        await w.db
          .update(w.s.ledgerEntries)
          .set({ note: `Read at ${offset}` })
          .where(eq(w.s.ledgerEntries.id, ids[0]!));
      }
      expect(seen, `${limit} a page`).toEqual(all);
    }
  });
});

describe("Download CSV", () => {
  it("Confirm the CSV holds every entry the filters match and nothing else, beyond one page, with the amounts, names and file name the screen shows", async () => {
    const w = await world();
    for (let i = 1; i <= 55; i++) {
      await w.must({
        date: "2027-02-10",
        amount: "2.00",
        category: "Food",
        note: `Pizza ${i}`,
      });
    }
    await w.must({
      direction: "out",
      date: "2027-02-20",
      amount: "600.00",
      category: "Supplies",
      note: "Banners",
    });
    await w.must({
      direction: "in",
      date: "2027-04-01",
      amount: "342.50",
      category: "Fundraising",
      note: "April sale",
    });

    const food = await w.file({
      from: "2027-02-01",
      to: "2027-02-28",
      category: "Food",
    });
    expect(food.fileName).toBe("ledger-2027-02-01-to-2027-02-28.csv");
    expect(food.rows).toHaveLength(55);
    expect(food.rows.every((r) => r.Category === "Food")).toBe(true);

    const feb = await w.file({ from: "2027-02-01", to: "2027-02-28" });
    expect(feb.rows).toHaveLength(56);
    expect(feb.rows.map((r) => r.Note)).not.toContain("April sale");
    const wanted = [
      "Date",
      "In or out",
      "Amount",
      "Category",
      "Note",
      "Recorded by",
    ];
    expect(feb.header.filter((h) => wanted.includes(h))).toEqual(wanted);
    expect(feb.rows.find((r) => r.Note === "Banners")).toMatchObject({
      Date: "2027-02-20",
      "In or out": "Out",
      Amount: "600.00",
      Category: "Supplies",
      "Recorded by": "Jordan Reyes",
    });

    const april = await w.file({ from: "2027-04-01", to: "2027-04-30" });
    expect(april.rows).toEqual([
      expect.objectContaining({
        Date: "2027-04-01",
        "In or out": "In",
        Amount: "342.50",
        Note: "April sale",
      }),
    ]);
  });

  it("Confirm with no filters the file covers the current term and is named for its dates, and an empty match gives just the headings", async () => {
    const w = await world();
    await w.must({ date: "2027-02-10", note: "In term" });
    await w.must({ date: "2026-12-01", note: "Before term" });
    const all = await w.file();
    expect(all.fileName).toBe("ledger-2027-01-19-to-2027-05-14.csv");
    expect(all.rows.map((r) => r.Note)).toEqual(["In term"]);
    const empty = await w.file({ category: "Travel" });
    expect(empty.rows).toEqual([]);
    expect(empty.header).toContain("Date");
  });

  it("Confirm a note that a spreadsheet would run as a formula is made harmless in the file", async () => {
    const w = await world();
    await w.must({ note: '=HYPERLINK("http://x.test")' });
    const f = await w.file();
    expect(f.rows[0]!.Note).not.toMatch(/^=/);
    expect(f.rows[0]!.Note).toContain("HYPERLINK");
  });

  it("Confirm each download is audited once and a refused one is not", async () => {
    const w = await world();
    await w.must({});
    const before = (await w.auditActions()).length;
    await w.file();
    const after = await w.auditActions();
    expect(after).toHaveLength(before + 1);
    expect(after.at(-1)).toMatchObject({
      action: "ledger.download",
      actorMemberId: w.treasurer.id,
    });
    const plain = await w.member();
    await w.download({ memberId: plain.id });
    expect(await w.auditActions()).toHaveLength(before + 1);
  });
});

describe("Who may, and the ledger switch", () => {
  it("Confirm only 'manage the ledger' may add, edit, delete or download, the CSV also needs 'download CSVs', and nobody signed in may", async () => {
    const w = await world();
    const id = await w.must({ note: "Keep me" });
    const duesOnly = await w.grantedOnly(
      {},
      "manage-dues-and-fees",
      "download-csvs",
    );
    const plain = await w.member();
    const noCsv = await w.grantedOnly({}, "manage-the-ledger");
    const entry = {
      direction: "in",
      date: "2027-02-01",
      amount: "5.00",
      category: "Other",
      note: "Sneaky",
    };
    for (const who of [{ memberId: duesOnly.id }, { memberId: plain.id }]) {
      expect(await w.actions.addEntry(w.db, who, entry)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await w.actions.editEntry(w.db, who, { id, ...entry })).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await w.actions.deleteEntry(w.db, who, { id })).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await w.download(who)).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await w.download({ memberId: noCsv.id })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(
      (await w.actions.addEntry(w.db, { memberId: noCsv.id }, entry)).ok,
    ).toBe(true);
    expect((await w.download(null)).error).toBe("not-signed-in");
    expect((await w.actions.addEntry(w.db, null, entry)).error).toBe(
      "not-signed-in",
    );
    const l = await w.list();
    expect(l.entries.map((e) => e.note).sort()).toEqual(["Keep me", "Sneaky"]);
    expect(
      (await w.auditActions()).filter((a) => a.action === "ledger.download"),
    ).toEqual([]);
  });

  it("Confirm the ledger switch has its own entry, and every action answers not found while it is off, even for an admin, and nothing changes", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    expect(FEATURES.map((f: { name: string }) => f.name)).toContain("ledger");

    const w = await world();
    const id = await w.must({ note: "Stays" });
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(
        (await load("drizzle-orm")).eq(w.s.featureSwitches.name, "ledger"),
      );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    const entry = {
      direction: "in",
      date: "2027-02-01",
      amount: "5.00",
      category: "Other",
      note: "Nope",
    };
    for (const who of [{ memberId: admin.id }, w.actor]) {
      for (const r of [
        await w.actions.addEntry(w.db, who, entry),
        await w.actions.editEntry(w.db, who, { id, ...entry }),
        await w.actions.deleteEntry(w.db, who, { id }),
        await w.download(who),
      ]) {
        expect(r.error).toBe("not-found");
      }
    }
    const l = await w.list();
    expect(l.entries.map((e) => e.note)).toEqual(["Stays"]);
  });
});
