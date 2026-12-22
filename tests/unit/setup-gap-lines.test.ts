import { expect, it } from "vitest";
import { gapLines } from "@/app/(app)/(shell)/setup/steps.ts";
import type { Gap } from "@/server/setup-gaps.ts";

const gap = (more: Partial<Gap>): Gap => ({
  id: "spring",
  name: "Spring 2027",
  soon: true,
  nobody: [],
  missing: [],
  ...more,
});
const lacks = (
  who: "board" | "treasurer",
  permissions: string[],
  more: Partial<Gap["missing"][number]> = {},
) => ({ who, all: false, admins: false, permissions, ...more });
const MONEY = ["Manage dues and fees", "Manage the ledger", "Manage the store"];

it("names who has no roles, together or on their own", () => {
  const both = [
    lacks("board", ["View reports"], { all: true }),
    lacks("treasurer", MONEY, { all: true }),
  ];
  expect(gapLines(gap({ missing: both }))).toEqual([
    "The executive board and the Treasurer have no roles for Spring 2027, so they can't do what officers do in it.",
  ]);
  expect(gapLines(gap({ missing: [both[1]] }))).toEqual([
    "The Treasurer has no roles for Spring 2027, so they can't do what officers do in it.",
  ]);
});

it("names what someone can't do, the first three and how many more", () => {
  expect(
    gapLines(gap({ missing: [lacks("board", [...MONEY, "View reports"])] })),
  ).toEqual([
    "Nobody on the executive board can manage dues and fees, manage the ledger, manage the store or do 1 other thing in Spring 2027.",
  ]);
  expect(gapLines(gap({ missing: [lacks("treasurer", MONEY)] }))).toEqual([
    "The Treasurer can't manage dues and fees, manage the ledger or manage the store in Spring 2027.",
  ]);
  expect(
    gapLines(
      gap({ missing: [lacks("board", [...MONEY, "View reports", "Email"])] }),
    ),
  ).toEqual([
    "Nobody on the executive board can manage dues and fees, manage the ledger, manage the store or do 2 other things in Spring 2027.",
  ]);
  expect(
    gapLines(gap({ missing: [lacks("board", MONEY.slice(0, 1))] })),
  ).toEqual([
    "Nobody on the executive board can manage dues and fees in Spring 2027.",
  ]);
});

it("leaves admins out in words when some of the holders are, since they can do everything", () => {
  const admins = { admins: true };
  expect(
    gapLines(
      gap({
        missing: [
          lacks("board", ["View reports"], admins),
          lacks("treasurer", ["Manage the store"], admins),
        ],
      }),
    ),
  ).toEqual([
    "Apart from admins, nobody on the executive board can view reports in Spring 2027.",
    "Apart from admins, the Treasurer can't manage the store in Spring 2027.",
  ]);
  expect(
    gapLines(
      gap({
        missing: [
          lacks("board", ["View reports"], { all: true, ...admins }),
          lacks("treasurer", MONEY, { all: true }),
        ],
      }),
    ),
  ).toEqual([
    "Apart from admins, the executive board and the Treasurer have no roles for Spring 2027, so they can't do what officers do in it.",
  ]);
});

it("says who nobody has been named for, first", () => {
  const nobody = (who: Gap["nobody"]) =>
    gapLines(gap({ nobody: who, missing: [lacks("treasurer", MONEY)] }))[0];
  expect(nobody(["treasurer"])).toBe(
    "Nobody holds Treasurer in Spring 2027 yet.",
  );
  expect(nobody(["board"])).toBe(
    "Nobody is on the executive board in Spring 2027 yet.",
  );
  expect(nobody(["board", "treasurer"])).toBe(
    "Nobody is on the executive board or holds Treasurer in Spring 2027 yet.",
  );
});
