import { expect, it } from "vitest";
import { filterOwes, type OwesShow } from "@/lib/report-filters.ts";

const row = (name: string, owedCents: number, charged = true) => ({
  name,
  accountTypeId: null,
  owedCents,
  overdue: false,
  charged,
});

const PEOPLE = [
  row("Alex Rivera", 4000),
  row("Hannah Park", 0),
  // Never charged: nothing to have paid up.
  row("Al Alum", 0, false),
  // Not charged this term, but still owes from before or for a store order.
  row("Noah Williams", 500, false),
];

const names = (show: OwesShow) =>
  filterOwes(PEOPLE, { show }).map((r) => r.name);

it("lists who owes, who is paid up or both, leaving out people who were never charged", () => {
  expect(names("owe")).toEqual(["Alex Rivera", "Noah Williams"]);
  expect(names("paid")).toEqual(["Hannah Park"]);
  expect(names("everyone")).toEqual([
    "Alex Rivera",
    "Hannah Park",
    "Noah Williams",
  ]);
});

it("keeps only the members with something overdue", () => {
  const late = { ...PEOPLE[0], overdue: true };
  expect(filterOwes([late, PEOPLE[3]], { overdueOnly: true })).toEqual([late]);
});
