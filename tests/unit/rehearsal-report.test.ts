import { expect, it } from "vitest";
import {
  busiestMinute,
  byName,
  problems,
  quantile,
  report,
  wentWell,
  type Call,
  type Rehearsal,
} from "@/scripts/rehearsal-report.ts";

// What a rehearsed meeting comes to, from what its phones wrote down.

const call = (over: Partial<Call> = {}): Call => ({
  at: 0,
  ms: 100,
  name: "Home",
  kind: "page",
  status: 200,
  bytes: 1_000,
  ...over,
});
const good: Rehearsal = {
  people: 3,
  signedIn: 3,
  signInSeconds: 300,
  checkedIn: 3,
  checkInSeconds: 120,
  twice: 0,
  rightCredit: 3,
  acted: { mistyped: 1, late: 1, twice: 1, weak: 1, lost: 1 },
  calls: [call()],
  limits: [
    { what: "Messages", used: 40, limit: 1_000, per: "a day", past: "wait" },
  ],
  notes: [],
};

it("finds the busiest minute wherever it starts", () => {
  expect(busiestMinute([])).toBe(0);
  // 50, 70 and 109 seconds are within one minute; 110 is a minute after 50.
  expect(busiestMinute([110_000, 0, 50_000, 109_000, 70_000])).toBe(3);
  expect(busiestMinute([0, 60_000])).toBe(1);
  expect(busiestMinute([0, 59_999])).toBe(2);
});

it("says what half and most of them were within", () => {
  const values = Array.from({ length: 20 }, (_, i) => i + 1);
  expect(quantile(values, 0.5)).toBe(10);
  expect(quantile(values, 0.95)).toBe(19);
  expect(quantile([7], 0.95)).toBe(7);
});

it("puts the slowest first, and leaves out what was made to go wrong", () => {
  const calls = [
    call({ ms: 200 }),
    call({ ms: 400 }),
    call({ name: "Scan", ms: 900 }),
    call({ name: "Scan", ms: 15_000, meant: true }),
    call({ name: "Sign in", kind: "save", ms: 5_000 }),
  ];
  expect(byName(calls, "page")).toEqual([
    { name: "Scan", count: 1, middle: 900, most: 900, slowest: 900 },
    { name: "Home", count: 2, middle: 200, most: 400, slowest: 400 },
  ]);
});

it("counts refusals and lost answers, but not a wrong password it typed itself", () => {
  const calls = [
    call({ status: 401, meant: true }),
    call({ name: "Sign in", status: 429 }),
    call({ name: "Sign in", status: 429 }),
    call({ status: 500 }),
    call({ name: "Scan", status: 0 }),
  ];
  expect(problems(calls)).toEqual([
    { what: "Sign in: 429, refused by a limit", count: 2 },
    { what: "Home: 500", count: 1 },
    { what: "Scan: no answer", count: 1 },
  ]);
});

it.each<[string, Partial<Rehearsal>]>([
  ["someone couldn't sign in", { signedIn: 2 }],
  ["someone isn't checked in", { checkedIn: 2 }],
  ["someone is on the list twice", { twice: 1 }],
  ["someone's credit is wrong", { rightCredit: 2 }],
  ["a page failed", { calls: [call({ status: 500 })] }],
  ["a limit was passed", { limits: [{ ...good.limits[0]!, used: 1_001 }] }],
])("didn't go well when %s", (_what, over) => {
  expect(wentWell(good)).toBe(true);
  expect(wentWell({ ...good, ...over })).toBe(false);
  expect(report({ ...good, ...over })).toContain("Something went wrong.");
});

it("says how much of each limit was used, and what was over it", () => {
  const text = report({
    ...good,
    limits: [
      {
        what: "Messages",
        used: 1_250,
        limit: 1_000,
        per: "a day",
        past: "wait",
      },
      {
        what: "Calls",
        used: 300,
        limit: 1_000_000,
        per: "a month",
        past: "stop",
      },
    ],
  });
  expect(text).toContain(
    "| Messages | 1,250 | 1,000 a day | 125% | 250 | wait |",
  );
  expect(text).toContain(
    "| Calls | 300 | 1,000,000 a month | under 0.1% | 0 | stop |",
  );
});
