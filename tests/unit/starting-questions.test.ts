import { expect, it } from "vitest";
import { carriesOnLine } from "@/app/(app)/(shell)/groups/carries-on";
import { termQuestions, type Carries } from "@/lib/term-changes";

const spring = {
  id: "spring",
  name: "Spring 2027",
  startsOn: "2027-01-26",
  endsOn: "2027-05-14",
  isCurrent: true,
};
const fall = {
  name: "Fall 2027",
  startsOn: "2027-08-24",
  endsOn: "2027-12-17",
  isCurrent: false,
};

const ask = (
  today: string,
  {
    carries = { reviewed: true } as Carries,
    saved = fall as typeof fall | null,
    change = {},
    others = [spring],
    startsNow = false,
  } = {},
) =>
  termQuestions({
    saved,
    next: { ...fall, ...change },
    others,
    today,
    carries,
    startsNow,
  });

it("says what comes along when a later term is made current, while another runs and in a break", () => {
  const change = { isCurrent: true };
  const [running] = ask("2027-04-10", { change });
  expect(running!.description).toBe(
    "Spring 2027 stops being current. Requirements switch to Fall 2027 now. The ones ticked in What carries over come with it. Everything else follows the dates, so it switches on Aug 24.",
  );
  expect(running!.unreviewed).toBeUndefined();
  const [between] = ask("2027-06-10", {
    change,
    carries: { reviewed: false },
  });
  expect(between!.description).toBe(
    "Spring 2027 stops being current. Fall 2027 starts now, with what's ticked in What carries over. Officers get their permissions on Aug 24, its first day.",
  );
  expect(between!.unreviewed).toBe(true);
  // Only the second starts the term, so only its answer agrees to that.
  expect([running!.starts, between!.starts]).toEqual([undefined, true]);
  // HQ doesn't carry anything over to it, so nothing is claimed.
  expect(
    ask("2027-06-10", { change, carries: null })[0]!.description,
  ).not.toContain("What carries over");
});

it("asks before a new term that already includes today starts, but not for one that's over or the first", () => {
  const add = (today: string, more = {}) =>
    ask(today, { saved: null, carries: "new", ...more }).map((q) => [
      q.title,
      q.description,
      q.button,
      q.starts,
    ]);
  expect(add("2027-08-30")).toEqual([
    [
      "Start Fall 2027 now?",
      "Its first day was Aug 24. Last term's officers, roles, requirements and statuses carry over as soon as you save.",
      "Create and start",
      true,
    ],
  ]);
  expect(add("2027-08-24")[0]![1]).toContain("Its first day is today.");
  expect(add("2028-01-10")).toEqual([]);
  expect(add("2027-08-30", { others: [] })).toEqual([]);
  expect(add("2027-07-30")).toEqual([]);
});

it("asks before new dates start a term, and says when nobody has reviewed it", () => {
  const change = { startsOn: "2027-08-20" };
  const [question] = ask("2027-08-21", {
    change,
    carries: { reviewed: false },
  });
  expect(question).toMatchObject({
    title: "Start Fall 2027 now?",
    description:
      "With these dates it includes today, so what's ticked in What carries over takes effect as soon as you save.",
    button: "Save and start",
    starts: true,
    unreviewed: true,
  });
});

it("still asks when HQ says saving starts it and the page didn't know", () => {
  expect(
    ask("2027-08-23", { carries: null, startsNow: true }).map((q) => q.title),
  ).toEqual(["Start Fall 2027 now?"]);
  expect(
    ask("2027-08-23", { saved: null, carries: null, startsNow: true })[0]!
      .description,
  ).toMatch(
    /^Its first day is tomorrow, and the app starts a term just before midnight\. Last term's officers/,
  );
  // New dates saved late the evening before.
  expect(
    ask("2027-08-19", { change: { startsOn: "2027-08-20" }, startsNow: true }),
  ).toMatchObject([
    {
      description:
        "With these dates it starts tomorrow, and the app starts a term just before midnight, so what's ticked in What carries over takes effect as soon as you save.",
      button: "Save and start",
    },
  ]);
});

it("says who has a position next when nobody is named for it", () => {
  expect(carriesOnLine(["Maya Chen"])).toBe(
    "Maya Chen carries on unless you name someone.",
  );
  expect(carriesOnLine(["Maya Chen", "Olive Park"])).toBe(
    "Maya Chen and Olive Park carry on unless you name someone, who replaces them both.",
  );
  expect(carriesOnLine(["Maya Chen", "Olive Park", "Sam Lee"])).toBe(
    "Maya Chen, Olive Park and Sam Lee carry on unless you name someone, who replaces them all.",
  );
  expect(
    carriesOnLine(["Maya Chen", "Olive Park", "Sam Lee", "Ada Reyes"]),
  ).toBe(
    "Maya Chen, Olive Park and 2 more carry on unless you name someone, who replaces them all.",
  );
  expect(carriesOnLine([])).toBe("Nobody carries on. It starts empty.");
});

it("asks before making a term current starts it with no current term to replace", () => {
  const change = { isCurrent: true };
  const others = [{ ...spring, isCurrent: false }];
  const [question, ...more] = ask("2027-06-10", { change, others });
  expect(more).toEqual([]);
  expect(question).toMatchObject({
    title: "Make Fall 2027 the current term?",
    description:
      "Fall 2027 starts now, with what's ticked in What carries over. Officers get their permissions on Aug 24, its first day.",
    button: "Make current",
    starts: true,
  });
  expect(question!.replaces).toBeUndefined();
  // Nothing starts while Spring runs, or when HQ carries nothing over.
  expect(ask("2027-04-10", { change, others })).toEqual([]);
  expect(ask("2027-06-10", { change, others, carries: null })).toEqual([]);
});

it("asks again, in the words for a break, when a page was opened before the last term ended", () => {
  // The page still thinks it's Spring's last day.
  const questions = ask("2027-05-14", {
    change: { isCurrent: true },
    startsNow: true,
  });
  expect(questions).toHaveLength(1);
  expect(questions[0]).toMatchObject({
    description:
      "Spring 2027 stops being current. Fall 2027 starts now, with what's ticked in What carries over. Officers get their permissions on Aug 24, its first day.",
    replaces: "spring",
    starts: true,
  });
});
