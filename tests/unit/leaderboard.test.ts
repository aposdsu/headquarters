import { describe, expect, it } from "vitest";
import {
  groupByClass,
  ordinal,
  rankByCredit,
  type BoardMember,
} from "@/lib/leaderboard";

const member = (
  name: string,
  credit: number,
  pnmClass: string | null = null,
): BoardMember => ({
  memberId: name,
  name,
  initials: name.slice(0, 2),
  photoUrl: null,
  pnmClass,
  classStart: pnmClass ? "2025-08-01" : "",
  credit,
});

describe("rankByCredit", () => {
  it("shares a rank between equal credit and skips the next", () => {
    const ranks = rankByCredit([
      member("a", 150),
      member("b", 90),
      member("c", 90),
      member("d", 30),
    ]).map((r) => r.rank);
    expect(ranks).toEqual([1, 2, 2, 4]);
  });

  it("puts everyone with no credit on one rank after those with some", () => {
    const ranks = rankByCredit([
      member("a", 0),
      member("b", 60),
      member("c", 0),
      member("d", 120),
    ]).map((r) => r.rank);
    expect(ranks).toEqual([3, 2, 3, 1]);
  });
});

describe("groupByClass", () => {
  it("adds up each class and averages over every member, including those with none", () => {
    const groups = groupByClass([
      member("a", 360, "Fall 2025"),
      member("b", 120, "Fall 2025"),
      member("c", 0, "Fall 2025"),
      member("d", 60),
    ]);
    expect(groups).toEqual([
      expect.objectContaining({
        pnmClass: "Fall 2025",
        members: 3,
        total: 480,
        average: 160,
      }),
      expect.objectContaining({ pnmClass: null, members: 1, average: 60 }),
    ]);
  });
});

describe("ordinal", () => {
  it("writes 1st, 2nd, 3rd, 4th, 11th, 12th and 23rd", () => {
    expect([1, 2, 3, 4, 11, 12, 23, 101].map(ordinal)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "23rd",
      "101st",
    ]);
  });
});
