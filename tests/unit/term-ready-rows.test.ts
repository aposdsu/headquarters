import { expect, it } from "vitest";
import { readyRows } from "@/app/(app)/(shell)/setup/steps.ts";
import type { Gap } from "@/server/setup-gaps.ts";

const EVERYTHING = {
  roles: true,
  positions: true,
  settings: true,
  dates: true,
};
const NOTHING = {
  roles: false,
  positions: false,
  settings: false,
  dates: false,
};
const term = (gap: Partial<Gap> = {}, empty: string[] = []) => ({
  id: "spring",
  gap: {
    id: "spring",
    name: "Spring 2027",
    soon: true,
    nobody: [],
    missing: [],
    ...gap,
  },
  empty,
  started: false,
  unreviewed: false,
  noStartDay: false,
  nothingToCopy: null,
});
const lacks = (
  who: "board" | "treasurer",
  permissions: string[],
  more: Partial<Gap["missing"][number]> = {},
) => ({ who, all: false, admins: false, permissions, ...more });
const GRANTS = "/permissions?tab=grants&term=spring";
const ASSIGN = "/groups/assign?term=spring";
const money = lacks("treasurer", ["Manage dues and fees", "Manage the ledger"]);

it("gives each thing a row without the term, which the box's header says", () => {
  expect(
    readyRows(
      term({
        nobody: ["board"],
        missing: [
          lacks("board", ["Manage shared files"], { admins: true }),
          money,
        ],
      }),
      EVERYTHING,
    ),
  ).toEqual([
    {
      href: ASSIGN,
      title: "Nobody is on the executive board yet",
      detail: "Name someone in Assign positions",
    },
    {
      href: GRANTS,
      title:
        "Apart from admins, nobody on the executive board can manage shared files",
      detail: "Give them roles in Permissions, under Grants",
    },
    {
      href: GRANTS,
      title: "The Treasurer can't manage dues and fees or manage the ledger",
      detail: "Give them roles in Permissions, under Grants",
    },
  ]);
});

it("says who has no roles in one row", () => {
  const none = (who: "board" | "treasurer") =>
    lacks(who, ["View reports"], { all: true });
  const title = (missing: Gap["missing"]) =>
    readyRows(term({ missing }), EVERYTHING).map((r) => r.title);
  expect(title([none("board"), none("treasurer")])).toEqual([
    "The executive board and the Treasurer have no roles",
  ]);
  expect(title([none("treasurer")])).toEqual(["The Treasurer has no roles"]);
});

it("shows each row only to someone who can fix it", () => {
  const both = term({ nobody: ["treasurer"], missing: [money] });
  const hrefs = (can: typeof EVERYTHING) =>
    readyRows(both, can).map((r) => r.href);
  expect(hrefs(EVERYTHING)).toEqual([ASSIGN, GRANTS]);
  expect(hrefs({ ...NOTHING, roles: true })).toEqual([GRANTS]);
  expect(hrefs({ ...NOTHING, positions: true })).toEqual([ASSIGN]);
  expect(hrefs(NOTHING)).toEqual([]);
});

it("counts the other empty positions, unless a row above already sends them there", () => {
  const row = (names: string[], gap: Partial<Gap> = {}) =>
    readyRows(term(gap, names), EVERYTHING).map((r) => [r.title, r.detail]);
  expect(row(["Publicity"])).toEqual([["1 position has nobody", "Publicity"]]);
  expect(row(["Mentorship Lead", "Sponsorship Lead", "Publicity"])).toEqual([
    [
      "3 positions have nobody",
      "Mentorship Lead, Sponsorship Lead and Publicity",
    ],
  ]);
  expect(
    row(["Treasurer", "Academic Chair", "Historian", "Publicity"]),
  ).toEqual([
    ["4 positions have nobody", "Treasurer, Academic Chair and 2 more"],
  ]);
  expect(row(["Treasurer", "Publicity"], { nobody: ["treasurer"] })).toEqual([
    ["Nobody holds Treasurer yet", "Name someone in Assign positions"],
  ]);
  expect(row([])).toEqual([]);
});

it("asks someone who can change settings to review a term that's nearly here, last", () => {
  const due = { ...term({ missing: [money] }), unreviewed: true };
  expect(readyRows(due, EVERYTHING).at(-1)).toEqual({
    href: "/settings/chapter/terms/spring/start",
    title: "Nobody has reviewed what carries over",
    detail: "It starts by itself, with last term's officers",
  });
  expect(readyRows(due, { ...EVERYTHING, settings: false })).toHaveLength(1);
});

it("says first why a term starts empty when the one it would carry over was deleted", () => {
  const empty = {
    ...term({ nobody: ["board"] }),
    nothingToCopy: "source-deleted" as const,
  };
  expect(readyRows(empty, EVERYTHING).map((r) => r.title)).toEqual([
    "Nothing carries over to this term",
    "Nobody is on the executive board yet",
  ]);
  expect(readyRows({ ...empty, started: true }, EVERYTHING)[0]).toEqual({
    href: "/settings/chapter/terms/spring/start",
    title: "Nothing carried over to this term",
    detail: "The term before it was deleted, so set this one up",
  });
  expect(
    readyRows({ ...empty, nothingToCopy: "first" }, EVERYTHING)[0]!.detail,
  ).toBe("No term before it has anything set up, so set this one up");
  expect(readyRows(empty, { ...EVERYTHING, settings: false })).toHaveLength(1);
});

it("asks only someone who can change term dates for the day requirements start", () => {
  const undecided = { ...term(), noStartDay: true };
  expect(readyRows(undecided, EVERYTHING)).toEqual([
    {
      href: "/settings/chapter/terms/spring#term-requirementsStartOn",
      title: "Nobody has chosen when requirements start",
      detail: "Until someone does, nobody is behind or reminded",
    },
  ]);
  expect(readyRows(undecided, { ...EVERYTHING, dates: false })).toEqual([]);
});
