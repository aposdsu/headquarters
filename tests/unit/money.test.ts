import { describe, expect, it } from "vitest";
import { money, moneyText, readMoney } from "@/lib/money.ts";
import { dayDate } from "@/lib/term-dates.ts";

describe("money", () => {
  it("writes cents as dollars with commas, and money to the member with a true minus", () => {
    expect(money(8500)).toBe("$85.00");
    expect(money(123456789)).toBe("$1,234,567.89");
    expect(money(0)).toBe("$0.00");
    expect(money(-4000)).toBe("\u2212$40.00");
    expect(moneyText(5)).toBe("0.05");
  });

  it("reads what's typed as whole cents, and says what's wrong otherwise", () => {
    expect(readMoney("85")).toBe(8500);
    expect(readMoney(" $1,085.5 ")).toBe(108550);
    expect(readMoney("0.10")).toBe(10);
    expect(readMoney("19.99")).toBe(1999);
    expect(readMoney("")).toEqual({ error: "Enter an amount, like 85.00." });
    for (const bad of ["85.001", "abc", "-5", "1e3", "."]) {
      expect(readMoney(bad), bad).toEqual({
        error: "Enter dollars and cents, like 85.00.",
      });
    }
    expect(readMoney("0.00")).toEqual({
      error: "Enter an amount more than $0.00.",
    });
    expect(readMoney("0", { allowZero: true })).toBe(0);
    expect(readMoney("100000.01")).toEqual({
      error: "Enter dollars and cents, like 85.00.",
    });
  });

  it("writes a date with its weekday", () => {
    expect(dayDate("2027-03-19")).toBe("Fri, Mar 19");
    expect(dayDate("2026-12-01")).toBe("Tue, Dec 1");
  });
});
