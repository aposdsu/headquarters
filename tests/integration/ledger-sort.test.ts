import { afterAll, beforeAll, expect, it } from "vitest";
import { ledgerEntries, terms } from "@/server/db/schema.ts";
import { listLedger } from "@/server/ledger.ts";
import { LEDGER_SORTS, pressed, type LedgerSort } from "@/lib/ledger-sort.ts";
import { createTestDb } from "../support/db.ts";

// The ledger in each order its headers offer, page by page, with the totals
// always of every entry the filters match.

const DATES = { from: "2027-01-01", to: "2027-05-31" };
let t: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  t = await createTestDb();
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: DATES.from,
    endsOn: DATES.to,
  });
  const entry = (
    note: string,
    direction: "in" | "out",
    cents: number,
    enteredOn: string,
  ) => ({ note, direction, cents, enteredOn, category: "Other" });
  await t.db
    .insert(ledgerEntries)
    .values([
      entry("small out", "out", 500, "2027-02-01"),
      entry("small in", "in", 700, "2027-02-02"),
      entry("large out", "out", 90000, "2027-02-03"),
      entry("large in", "in", 40000, "2027-02-04"),
      entry("same out, later", "out", 500, "2027-02-05"),
    ]);
});
afterAll(() => t.close());

const notes = async (sort?: LedgerSort, page = {}) =>
  (await listLedger(t.db, { ...DATES, sort, ...page })).entries.map(
    (e) => e.note,
  );

it("Puts the newest first, and the other way round when asked", async () => {
  const newest = [
    "same out, later",
    "large in",
    "large out",
    "small in",
    "small out",
  ];
  expect(await notes()).toEqual(newest);
  expect(await notes("date")).toEqual(newest);
  expect(await notes("date-up")).toEqual(newest.toReversed());
});

it("Orders the amount as it's written, money out below nothing", async () => {
  expect(await notes("amount")).toEqual([
    "large in",
    "small in",
    "same out, later",
    "small out",
    "large out",
  ]);
  expect(await notes("amount-up")).toEqual([
    "large out",
    "same out, later",
    "small out",
    "small in",
    "large in",
  ]);
});

it("Orders In and Out by their own amounts, and leaves the entries without one until last", async () => {
  expect((await notes("in")).slice(0, 2)).toEqual(["large in", "small in"]);
  expect((await notes("in-up")).slice(0, 2)).toEqual(["small in", "large in"]);
  expect((await notes("out")).slice(0, 3)).toEqual([
    "large out",
    "same out, later",
    "small out",
  ]);
  expect((await notes("out-up")).slice(0, 3)).toEqual([
    "same out, later",
    "small out",
    "large out",
  ]);
});

it("Gives every entry once over the pages, with the totals of them all on each", async () => {
  for (const sort of LEDGER_SORTS) {
    const paged: string[] = [];
    for (const offset of [0, 2, 4]) {
      const page = { limit: 2, offset };
      paged.push(...(await notes(sort, page)));
      expect(await listLedger(t.db, { ...DATES, sort, ...page })).toMatchObject(
        {
          count: 5,
          inCents: 40700,
          outCents: 91000,
          netCents: -50300,
        },
      );
    }
    expect(paged, sort).toEqual(await notes(sort));
  }
});

it("Turns a column round when its header is pressed again", () => {
  expect(pressed("amount", "date")).toBe("amount");
  expect(pressed("amount", "amount")).toBe("amount-up");
  expect(pressed("amount", "amount-up")).toBe("amount");
  expect(pressed("date", "date")).toBe("date-up");
});
