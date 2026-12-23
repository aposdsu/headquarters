import { describe, expect, it } from "vitest";
import {
  choiceLine,
  chosenTerms,
  questionWords,
  stopWords,
  termLine,
} from "@/app/(app)/system/feature-switches/[name]/term-words.ts";
import type { SwitchOnTerm } from "@/server/term-start.ts";

const term = (
  name: string,
  more: Partial<SwitchOnTerm> = {},
): SwitchOnTerm => ({
  id: name,
  name,
  startsOn: "2027-08-24",
  from: "Spring 2027",
  what: "choose",
  because: null,
  nothingYet: null,
  settledOn: null,
  ticked: true,
  daysAway: 90,
  people: 0,
  statuses: 0,
  ...more,
});
const left = (
  because: SwitchOnTerm["because"],
  more: Partial<SwitchOnTerm> = {},
) => term("Spring 2027", { what: "leave", because, ...more });
const soon = term("Summer 2027", { ticked: false, daysAway: 5 });

it("sends every term with a choice, ticked or not, and the first day it showed for each term", () => {
  const terms = [
    left("under-way", { startsOn: "2027-01-19" }),
    soon,
    term("Fall 2027"),
  ];
  const firstDays = {
    "Spring 2027": "2027-01-19",
    "Summer 2027": "2027-08-24",
    "Fall 2027": "2027-08-24",
  };
  expect(chosenTerms(terms, {})).toEqual({
    carry: ["Fall 2027"],
    leave: ["Summer 2027"],
    firstDays,
  });
  expect(
    chosenTerms(terms, { "Summer 2027": true, "Fall 2027": false }),
  ).toEqual({ carry: ["Summer 2027"], leave: ["Fall 2027"], firstDays });
});

it("says the choice is final the first time, and still stands after that", () => {
  const after = "Each term added from now on is carried over.";
  expect(questionWords([left("under-way"), term("Fall 2027")])).toEqual({
    before: "What you choose here is final for the terms there are:",
    after,
  });
  expect(questionWords([left("under-way")])).toEqual({
    before: "HQ leaves the term that's under way as it is:",
    after,
  });
  // One with nothing to carry over yet is chosen about like any other.
  const yet = term("Fall 2027", { from: null, nothingYet: "first" });
  expect(questionWords([left("under-way"), yet]).before).toMatch(/is final/);
  expect(questionWords([{ ...yet, what: "carry" }]).before).toMatch(
    /still stands:$/,
  );
  expect(
    questionWords([
      term("Fall 2027", { what: "carry", settledOn: "2027-03-15" }),
    ]),
  ).toEqual({
    before: "What was chosen when it was first switched on still stands:",
    after: null,
  });
  // Added while it was off, and every term chosen about is over.
  expect(questionWords([term("Fall 2028", { what: "carry" })]).before).toMatch(
    /still stands:$/,
  );
  expect(questionWords([]).before).toMatch(/^There are no terms to decide/);
});

describe("a term's line", () => {
  it("says it carries over, or why it's left as it is", () => {
    expect(termLine(term("Fall 2027"))).toBe(
      "Carried over from Spring 2027 on Aug 24, unless you choose otherwise when you turn this on",
    );
    expect(termLine(soon)).toBe(
      "Starts in 5 days, so it isn't carried over unless you choose it when you turn this on",
    );
    expect(termLine(term("Fall 2027", { what: "carry" }))).toBe(
      "Carried over from Spring 2027 on Aug 24",
    );
    expect(termLine(left("under-way"))).toBe("Left as it is: it's under way");
    expect(termLine(left("chosen", { settledOn: "2027-03-15" }))).toBe(
      "Left as it is: chosen on Mar 15",
    );
    expect(termLine(left("began-while-off"))).toBe(
      "Left as it is: it began while this was off",
    );
    expect(termLine(left("first"))).toBe(
      "Left as it is: no term before it had anything set up",
    );
    expect(termLine(left("source-deleted"))).toBe(
      "Left as it is: the term before it was deleted",
    );
  });

  it("says there's nothing to carry over yet, with or without a choice", () => {
    const yet = (more: Partial<SwitchOnTerm>) =>
      term("Fall 2027", { from: null, ...more });
    for (const more of [
      {},
      { what: "carry" as const },
      { ticked: false, daysAway: 5 },
    ]) {
      expect(termLine(yet({ nothingYet: "first", ...more }))).toBe(
        "Nothing to carry over yet: no term before it has anything set up",
      );
    }
    expect(termLine(yet({ nothingYet: "source-deleted" }))).toBe(
      "Nothing to carry over yet: the term before it was deleted",
    );
    expect(choiceLine(yet({ nothingYet: "first" }), true)).toBe(
      "Nothing to carry over yet: no term before it has anything set up. HQ looks again the evening before Aug 24.",
    );
    expect(choiceLine(yet({ nothingYet: "first" }), false)).toBe(
      "It starts on Aug 24 with only what's been set up by hand.",
    );
  });

  it("changes with the tick, and counts what stays", () => {
    const carried =
      "Officers, roles, requirements and statuses from Spring 2027, on Aug 24.";
    const byHand = "It starts on Aug 24 with only what's been set up by hand.";
    expect(choiceLine(term("Fall 2027"), true)).toBe(carried);
    expect(choiceLine(term("Fall 2027", { people: 2 }), true)).toBe(
      `${carried} Keeps the 2 people already named.`,
    );
    expect(
      choiceLine(term("Fall 2027", { people: 1, statuses: 1 }), true),
    ).toBe(
      `${carried} Keeps the 1 person already named and the 1 status already set.`,
    );
    expect(choiceLine(term("Fall 2027"), false)).toBe(byHand);
    expect(choiceLine(soon, false)).toBe(
      `Not ticked, because it starts in 5 days and there's little time to review it. ${byHand}`,
    );
    expect(choiceLine({ ...soon, daysAway: 1 }, false)).toContain(
      "it starts tomorrow and",
    );
  });
});

it("names the next term that won't start while it's off", () => {
  const first =
    "Within a minute, no term starts by itself and no reminders go out.";
  expect(stopWords([left("under-way")])).toBe(first);
  expect(stopWords([term("Fall 2027", { what: "carry" })])).toBe(
    `${first} Fall 2027 won't have last term's officers on Aug 24 unless this is back on by then.`,
  );
});
