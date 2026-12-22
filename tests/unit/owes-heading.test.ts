import { expect, it } from "vitest";
import {
  filterOwes,
  owesHeading,
  type OwesFilterRow,
  type OwesShow,
} from "@/lib/report-filters.ts";

const row = (name: string, owedCents: number, charged = true) => ({
  name,
  accountTypeId: null,
  owedCents,
  nextDue: null,
  charged,
});
const heading = (show: OwesShow, rows: OwesFilterRow[]) =>
  owesHeading(show, filterOwes(rows, { show }, "2027-02-10"));

const PEOPLE = [
  row("Alex Rivera", 4000),
  row("Jordan Lee", 12_000),
  row("Hannah Park", 0),
  row("Diego Flores", 0),
  row("Maya Chen", 0),
  // Never charged: nothing to have paid up.
  row("Al Alum", 0, false),
  // Not charged this term, but still owes from before or for a store order.
  row("Noah Williams", 500, false),
];

it("says what the list shows for each Show choice, leaving out people who were never charged", () => {
  expect(heading("owe", PEOPLE)).toBe("3 members owe $165.00");
  expect(heading("paid", PEOPLE)).toBe("3 members paid up");
  expect(heading("everyone", PEOPLE)).toBe("6 members, 3 owe $165.00");
});

it("words one member and nobody owing", () => {
  const [alex, , hannah, diego] = PEOPLE;
  expect(heading("owe", [alex])).toBe("1 member owes $40.00");
  expect(heading("paid", [hannah])).toBe("1 member paid up");
  expect(heading("everyone", [alex, hannah])).toBe("2 members, 1 owes $40.00");
  expect(heading("everyone", [hannah, diego])).toBe("2 members, nobody owes");
});

it("never says anyone owes $0.00", () => {
  for (const show of ["owe", "paid", "everyone"] as const) {
    expect(heading(show, [])).not.toContain("$0.00");
    expect(heading(show, [row("Hannah Park", 0)])).not.toContain("$0.00");
  }
});
