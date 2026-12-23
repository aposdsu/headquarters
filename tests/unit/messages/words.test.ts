import { describe, expect, it } from "vitest";
import {
  dayName,
  folded,
  isOnlyEmoji,
  lineSays,
  listTime,
  pieces,
  shortName,
  some,
} from "@/app/(app)/(shell)/messages/words";

const ZONE = "America/Los_Angeles";
const at = (iso: string) => new Date(iso).getTime();
const NOW = at("2027-03-16T21:00:00Z"); // Tue, Mar 16, 2:00 PM there.

describe("addresses in a message", () => {
  const hrefs = (text: string) =>
    pieces(text).flatMap((piece) => piece.href ?? []);

  it("keeps every character of what was written", () => {
    const text = "See https://a.org/x?y=1, or a@b.edu.\n(619) 555-0142!";
    expect(
      pieces(text)
        .map((piece) => piece.text)
        .join(""),
    ).toBe(text);
  });

  it.each([
    ["Go to sandiego.gov/mission-bay.", ["https://sandiego.gov/mission-bay"]],
    ["https://x.example/a(b)", ["https://x.example/a(b"]],
    ["write jo@school.edu", ["mailto:jo@school.edu"]],
    ["https://a.org/x\u202egnp.exe", ["https://a.org/x"]],
    ["https://a.org:8080 and a.org:", ["https://a.org:8080", "https://a.org"]],
    ["see a.org.\n<b.org>", ["https://a.org", "https://b.org"]],
    ["a.org... or b.org?!", ["https://a.org", "https://b.org"]],
    ["(sandiego.gov)\u201d", ["https://sandiego.gov"]],
    ["\u201cSandiego.gov/a\u201d, ok", ["https://Sandiego.gov/a"]],
    ["Https://a.org/caf\u00e9", ["Https://a.org/caf\u00e9"]],
    ["call (619) 555-0142.", ["tel:6195550142"]],
    ["619-555-0142 or +1 619 555 0142", ["tel:6195550142", "tel:+16195550142"]],
  ])("%s", (text, expected) => expect(hrefs(text)).toEqual(expected));

  it.each([
    "javascript:alert(1)",
    "6195550142",
    "order 123-456-78901",
    "e.g.this and file.txt",
    "<b>not bold</b>",
    // Letters of other alphabets beside, before and after a to z.
    "https://\u0430pple.com",
    "\u0430pple.com",
    "\u00e9cole.org",
    "https://apple.com\u0430",
    "apple.com.\u0430u",
    "https://\u017fite.com",
    "\u0430bob@school.edu",
    "bob@school.edu\u0430",
    // Characters that show nothing: a zero-width space and joiner, a soft
    // hyphen, a right-to-left mark and override, a filler.
    "https://a\u200bpple.com",
    "https://a\u200dpple.com",
    "https://a\u00adpple.com",
    "https://apple.com\u200f",
    "\u202ehttps://apple.com",
    "https://a\u034fpple.com",
    "https://a\u3164pple.com",
    // Hyphens, dots and spaces that aren't the usual ones.
    "https://wells\u2011fargo.com",
    "https://wells.com\u2011fargo.com",
    "https://www\u2024apple.com",
    "https://a\u200apple.com",
    "https://a\ufeffpple.com",
    "https://apple.com@example.org",
    "apple.com.example",
  ])("leaves %s as words", (text) => expect(hrefs(text)).toEqual([]));
});

describe("emoji alone", () => {
  it.each(["🎉", "🎉🙌", "👍🏽 ❤️ 😂", "👩‍👩‍👧", "🇺🇸"])("%s is large", (text) =>
    expect(isOnlyEmoji(text)).toBe(true),
  );
  it.each(["", "🎉🎉🎉🎉", "ok 👍", "12", "#"])("%s isn't", (text) =>
    expect(isOnlyEmoji(text)).toBe(false),
  );
});

describe("times", () => {
  it.each([
    ["2027-03-16T21:00:00Z", "2:00 PM", "Today"],
    ["2027-03-16T06:59:00Z", "Yesterday", "Yesterday"],
    ["2027-03-13T20:00:00Z", "Sat", "Sat, Mar 13"],
    ["2027-03-09T20:00:00Z", "Mar 9", "Tue, Mar 9"],
    ["2026-12-31T20:00:00Z", "Dec 31", "Thu, Dec 31, 2026"],
  ])("%s", (iso, inList, inChat) => {
    expect(listTime(at(iso), NOW, ZONE)).toBe(inList);
    expect(dayName(at(iso), NOW, ZONE)).toBe(inChat);
  });
});

describe("names", () => {
  it("shows two people with one first name in full", () => {
    const chat = ["Grace Liu", "Grace Patel", "Noah Williams"];
    expect(chat.map((name) => shortName(name, chat))).toEqual([
      "Grace Liu",
      "Grace Patel",
      "Noah",
    ]);
  });
  it("counts who isn't named", () => {
    expect(some(["A", "B"])).toBe("A and B");
    expect(some(["A", "B", "C", "D"], 9)).toBe("A, B, C and 6 others");
  });
});

it("folds a long message at the end of a word", () => {
  expect(folded("short")).toBeNull();
  const start = folded("word ".repeat(300))!;
  expect(start.length).toBeLessThan(810);
  expect(start).toMatch(/word… $/);
  expect(folded("a".repeat(1000))).toBe(`${"a".repeat(800)}… `);
});

describe("the line when someone stops being a group admin", () => {
  const names: Record<string, string> = { me: "you", noah: "Noah Williams" };
  const says = (byMemberId: string | undefined, memberId: string) =>
    lineSays(
      {
        key: "k",
        at: NOW,
        what: "stopped-admin",
        byMemberId,
        memberIds: [memberId],
      },
      (id) => names[id]!,
    );

  it.each([
    ["me", "noah", "You removed Noah Williams as a group admin"],
    ["me", "me", "You are no longer a group admin"],
    ["noah", "noah", "Noah Williams is no longer a group admin"],
    [undefined, "noah", "Noah Williams is no longer a group admin"],
  ])("done by %s to %s", (by, to, words) => expect(says(by, to)).toBe(words));
});
