import { expect, it } from "vitest";
import {
  noPermissionsToday,
  officersTerm,
  termQuestions,
} from "@/lib/term-changes.ts";

const spring = {
  id: "spring",
  name: "Spring 2027",
  startsOn: "2027-01-26",
  endsOn: "2027-05-14",
  isCurrent: true,
};
const summer = {
  id: "summer",
  name: "Summer 2027",
  startsOn: "2027-06-01",
  endsOn: "2027-08-14",
  isCurrent: false,
};
const ask = (
  saved: typeof spring | null,
  change: Partial<typeof spring>,
  others: (typeof spring)[],
  today = "2027-03-10",
) =>
  termQuestions({
    saved,
    next: { ...(saved ?? summer), ...change },
    others,
    today,
  }).map((q) => [q.title, q.description, q.button, q.takesAway]);

const outside = [
  "Spring 2027 won't include today",
  "Officers lose their permissions as soon as you save. Only admins have theirs until a term includes today.",
  "Change dates",
  true,
];

it("asks before new dates leave today out, by the first day or the last, current or not", () => {
  expect(ask(spring, { startsOn: "2027-03-11" }, [summer])).toEqual([outside]);
  expect(ask(spring, { endsOn: "2027-03-09" }, [summer])).toEqual([outside]);
  expect(
    ask({ ...spring, isCurrent: false }, { endsOn: "2027-03-01" }, []),
  ).toEqual([outside]);
});

it("asks nothing while today stays in and the last day doesn't move, or for a term today isn't in", () => {
  expect(ask(spring, { startsOn: "2027-03-10" }, [summer])).toEqual([]);
  expect(ask(spring, { name: "Spring" }, [summer])).toEqual([]);
  expect(ask(summer, { endsOn: "2027-08-20" }, [spring])).toEqual([]);
});

it("says when officers lose their permissions on an earlier last day, and until when", () => {
  const last = (endsOn: string, others: (typeof spring)[]) =>
    ask(spring, { endsOn }, others)[0].slice(0, 3);
  expect(last("2027-05-08", [summer])).toEqual([
    "Change Spring 2027's last day to May 8?",
    "Officers whose position has no hand-over lose their permissions at the end of May 8, not May 14. After that, only admins have theirs until Summer 2027 starts on Jun 1.",
    "Change last day",
  ]);
  expect(last("2027-05-08", [])[1]).toMatch(
    /only admins have theirs until a term includes that day\.$/,
  );
  // Today itself is still in the term.
  expect(last("2027-03-10", [])[0]).toBe(
    "Change Spring 2027's last day to Mar 10?",
  );
  expect(last("2027-05-20", [summer])[1]).toBe(
    "Officers keep their permissions until the end of May 20, not May 14.",
  );
  // Summer starts the next day, so nobody goes without.
  expect(last("2027-05-08", [{ ...summer, startsOn: "2027-05-09" }])[1]).toBe(
    "Officers whose position has no hand-over lose their permissions at the end of May 8, not May 14.",
  );
});

it("says what a new current term switches now and what waits for its first day", () => {
  const current = (today: string, others = [spring], change = {}) =>
    ask(summer, { isCurrent: true, ...change }, others, today)[0];
  expect(current("2027-03-10")).toEqual([
    "Make Summer 2027 the current term?",
    "Spring 2027 stops being current. Requirements switch to Summer 2027 now. Everything else follows the dates, so it switches on Jun 1.",
    "Make current",
    false,
  ]);
  expect(current("2027-05-20")[1]).toBe(
    "Spring 2027 stops being current. The app switches to Summer 2027 now, and officers get their permissions on Jun 1, its first day.",
  );
  expect(current("2027-06-10")[1]).toBe(
    "Spring 2027 stops being current. Requirements switch to Summer 2027 now. Everything else follows the dates, so it uses Summer 2027 already.",
  );
});

it("says first that a new current term is over, since choosing it is probably a slip", () => {
  const over = (today: string, others: (typeof spring)[]) =>
    ask({ ...spring, isCurrent: false }, { isCurrent: true }, others, today)[0];
  const current = { ...summer, isCurrent: true };
  expect(over("2027-06-10", [current])).toEqual([
    "Make Spring 2027 the current term?",
    "Spring 2027 ended on May 14. Summer 2027 stops being current. Requirements switch back to Spring 2027 now. Everything else follows the dates, so it stays on Summer 2027.",
    "Make current",
    false,
  ]);
  expect(over("2027-05-20", [current])[1]).toBe(
    "Spring 2027 ended on May 14. Summer 2027 stops being current. The app switches back to Spring 2027 now, and only admins have their permissions until a term includes today.",
  );
});

it("asks nothing when no term was current, and asks both when one save makes a term current and moves it off today", () => {
  const unmarked = { ...spring, isCurrent: false };
  expect(ask(unmarked, { isCurrent: true }, [summer])).toEqual([]);
  expect(ask(null, { isCurrent: true }, [])).toEqual([]);
  expect(
    ask(unmarked, { isCurrent: true, startsOn: "2027-04-01" }, [
      { ...summer, isCurrent: true },
    ]).map((q) => q[2]),
  ).toEqual(["Make current", "Change dates"]);
});

it("says when officers can use their permissions while no term includes today", () => {
  const note = (today: string, others = [summer], term = spring) =>
    noPermissionsToday(term, others, today);
  expect(note("2027-01-10")).toBe(
    "Only admins have their permissions until Jan 26, when this term starts. If it has already started, change its first day.",
  );
  // Another term starts sooner than this one would again.
  expect(note("2027-05-20")).toMatch(/until Jun 1, when Summer 2027 starts\./);
  expect(note("2027-08-15")).toBe(
    "Only admins have their permissions, because no term includes today. Add the term you're in, or change this one's dates.",
  );
  // Today is in this term, or in another one: officers have theirs.
  expect(note("2027-01-26")).toBeNull();
  expect(note("2027-06-01")).toBeNull();
  expect(note("2027-01-10", [], { ...spring, startsOn: "" })).toBeNull();
});

it("names the term that stops being current, for the server to check", () => {
  const [question] = termQuestions({
    saved: null,
    next: { ...summer, isCurrent: true },
    others: [spring],
    today: "2027-03-10",
  });
  expect(question.replaces).toBe("spring");
});

it("finds the term officers have their permissions in: today's, or the next to start, never one that's over", () => {
  const on = (today: string) => officersTerm([summer, spring], today)?.id;
  expect(on("2027-01-01")).toBe("spring");
  expect(on("2027-05-14")).toBe("spring");
  expect(on("2027-05-15")).toBe("summer");
  expect(on("2027-08-15")).toBeUndefined();
});
