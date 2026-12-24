import { expect, it } from "vitest";
import { heldDates, heldInTerm } from "@/lib/held-dates.ts";

it("says the year once when both days are in it", () => {
  const dates = (from: string | null, until: string) =>
    heldDates({ from, until });
  expect(dates("2026-10-02", "2026-11-14")).toBe("Oct 2 to Nov 14, 2026");
  expect(dates("2026-12-30", "2027-01-05")).toBe("Dec 30, 2026 to Jan 5, 2027");
  expect(dates("2026-11-14", "2026-11-14")).toBe("Nov 14, 2026");
  expect(dates(null, "2026-11-14")).toBe("Until Nov 14, 2026");
});

it("counts only the days in the term, and none once the term has moved past them", () => {
  const held = { heldFrom: "2026-08-01", endedOn: "2026-11-14" };
  expect(heldInTerm(held, "2026-08-24")).toEqual({
    from: "2026-08-24",
    until: "2026-11-14",
  });
  expect(heldInTerm({ ...held, heldFrom: null }, "2026-08-24")).toEqual({
    from: null,
    until: "2026-11-14",
  });
  expect(heldInTerm(held, "2026-11-15")).toBeNull();
});
