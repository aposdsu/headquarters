import { expect, it } from "vitest";
import { MONTH_NAMES, SHORT_MONTH_NAMES } from "@/lib/month-names.ts";
import { shortDate } from "@/lib/term-dates.ts";

it("lists the months the way the browser's English names do", () => {
  const fromIntl = Array.from({ length: 12 }, (_, i) =>
    new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-US", {
      month: "long",
      timeZone: "UTC",
    }),
  );
  expect(MONTH_NAMES).toEqual(fromIntl);
});

it("shortens each month to its first three letters", () => {
  expect(SHORT_MONTH_NAMES).toHaveLength(12);
  expect(SHORT_MONTH_NAMES[0]).toBe("Jan");
  expect(SHORT_MONTH_NAMES[8]).toBe("Sep");
});

it("still words a term date with the short month", () => {
  expect(shortDate("2026-08-24")).toBe("Aug 24, 2026");
});
