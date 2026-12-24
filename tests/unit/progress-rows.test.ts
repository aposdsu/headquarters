import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { inPace } from "../../app/(app)/(shell)/requirements/[id]/progress.tsx";
import {
  countsLine,
  ProgressRows,
} from "../../app/(app)/(shell)/requirements/progress-rows.tsx";
import type { ProgressRow } from "@/server/progress.ts";

// What a member reads on their own progress rows about what's left to sign up
// for, and who the officers' Behind filter keeps.

const H = 60;
const service: ProgressRow = {
  requirementId: "service",
  name: "Service",
  color: "blue",
  kind: "hours",
  target: 15 * H,
  adjusted: false,
  term: 8 * H,
  year: 8 * H,
  allTime: 8 * H,
  neededByNow: 6 * H + 34,
  waiting: 0,
  signedUp: 0,
  hasHandCredit: false,
  blockHandCredit: false,
  cap: null,
  status: "on-pace",
};

function read(over: Partial<ProgressRow>, own = true) {
  const html = renderToStaticMarkup(
    createElement(ProgressRows, { rows: [{ ...service, ...over }], own }),
  );
  return {
    text: html
      .split(/<[^>]*>/)
      .join("")
      .replace(/\s+/g, " "),
    bar: /role="img" aria-label="([^"]*)"/.exec(html)?.[1],
  };
}

describe("what's left to sign up for", () => {
  it("goes by the whole term's amount, not by what's needed by now", () => {
    // Ahead of today's 6h 34m with nothing signed up, and 7h short of the 15h.
    const { text } = read({});
    expect(text).toContain("7h more to sign up for");
    expect(text).not.toContain("Signed up for enough");
  });

  it("says enough only once what's done, waiting and signed up cover it", () => {
    const at = (waiting: number, signedUp: number) =>
      read({ waiting: waiting * H, signedUp: signedUp * H }).text;
    expect(at(3, 3)).toContain("1h more to sign up for");
    expect(at(3, 4)).toContain("Signed up for enough");
    expect(at(7, 0)).toContain("Signed up for enough");
    expect(at(0, 9)).toContain("Signed up for enough");
  });

  it("is worked out the same way for someone behind, and for a count", () => {
    expect(read({ term: 2 * H, status: "behind" }).text).toContain(
      "13h more to sign up for",
    );
    expect(
      read({ kind: "count", target: 6, term: 3, neededByNow: 3 }).text,
    ).toContain("3 more to sign up for");
  });

  it("asks for nothing when the amount is met or 0", () => {
    expect(read({ term: 15 * H, status: "met" }).text).not.toContain("sign up");
    const zero = read({ target: 0, term: 0, neededByNow: 0, status: "met" });
    expect(zero.text).toContain("0 required");
    expect(zero.text).not.toContain("sign up");
  });
});

describe("hours waiting to be counted", () => {
  it("come first, then what's signed up, in the words and the bar's name", () => {
    const { text, bar } = read({ waiting: 3 * H, signedUp: 2 * H });
    expect(text).toContain(
      "8h of 15h done · 3h waiting to be counted · 2h signed up",
    );
    expect(bar).toBe("53%, on pace, 3h waiting to be counted, 2h signed up");
    expect(text).toContain("2h more to sign up for");
  });

  it("say nothing when there are none", () => {
    expect(read({}).text).not.toContain("waiting");
    expect(read({}, false).text).toContain("8h of 15h");
    expect(read({}, false).text).not.toContain("done");
  });

  it("show to an officer too, but never what's only signed up for", () => {
    const { text, bar } = read({ waiting: 3 * H, signedUp: 2 * H }, false);
    expect(text).toContain("8h of 15h done · 3h waiting to be counted");
    expect(text).not.toContain("signed up");
    expect(text).not.toContain("sign up");
    expect(bar).toBe("53%, on pace, 3h waiting to be counted");
  });

  it("show on a percentage requirement as events", () => {
    const { text } = read({
      kind: "percentage",
      target: 9,
      term: 0,
      neededByNow: null,
      waiting: 1,
      signedUp: 2,
      status: "on-pace",
      attendance: {
        percent: 75,
        total: 12,
        done: 0,
        left: 12,
        toCome: 11,
        excused: 0,
        yearTotal: 12,
        allTimeTotal: 12,
        soFar: false,
        ended: false,
      },
    });
    expect(text).toContain(
      "0 of 12 attended · 1 waiting to be counted · 2 signed up",
    );
    expect(text).toContain("6 more to sign up for");
  });
});

describe("what counts while hand credit is blocked", () => {
  const line = (over: Partial<ProgressRow>) =>
    countsLine({ ...service, blockHandCredit: true, ...over });

  it("says credit already added by hand still counts, up to the cap", () => {
    expect(line({ hasHandCredit: true, cap: 5 * H })).toBe(
      "Counts: events that give Service credit. What officers added by hand before still counts, up to 5h.",
    );
    expect(line({ hasHandCredit: true })).toBe(
      "Counts: events that give Service credit. What officers added by hand before still counts.",
    );
  });

  it("names only events for someone with none", () => {
    expect(line({ cap: 5 * H })).toBe(
      "Counts: events that give Service credit.",
    );
  });
});

describe("the officers' Pace filter", () => {
  it("keeps members who can't meet it under Behind, as the count over the table does", () => {
    expect(inPace("behind", "behind")).toBe(true);
    expect(inPace("cant-meet", "behind")).toBe(true);
    expect(inPace("on-pace", "behind")).toBe(false);
    expect(inPace("met", "behind")).toBe(false);
  });

  it("still finds only the ones who can't meet it, and everyone with no choice", () => {
    expect(inPace("cant-meet", "cant-meet")).toBe(true);
    expect(inPace("behind", "cant-meet")).toBe(false);
    expect(inPace("cant-meet", "")).toBe(true);
    expect(inPace("counter", "")).toBe(true);
  });

  it("finds the ones whose requirements haven't started, who are in no other choice", () => {
    expect(inPace("not-started", "not-started")).toBe(true);
    expect(inPace("on-pace", "not-started")).toBe(false);
    expect(inPace("not-started", "behind")).toBe(false);
    expect(inPace("not-started", "on-pace")).toBe(false);
  });
});
