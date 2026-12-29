import { describe, expect, it } from "vitest";
import {
  formatPhone,
  phoneMatches,
  readPhone,
  telHref,
  typePhone,
} from "@/lib/phone.ts";

const STANDARD = "+1 (619) 555-0134";

describe("readPhone", () => {
  it.each([
    "6195550134",
    "619-555-0134",
    "619.555.0134",
    "(619) 555-0134",
    "  (619)555-0134 ",
    "1 619 555 0134",
    "16195550134",
    "+16195550134",
    "+1 (619) 555-0134",
    "(+1) 619 555 0134",
    "619\u00a0555\u00a00134",
    "\u202a(619) 555-0134\u202c",
  ])("reads %j as a US number", (typed) => {
    expect(readPhone(typed)).toBe(STANDARD);
  });

  it.each(["+44 20 7946 0958", "+354 123 4567", "+52-55-1234-5678"])(
    "keeps %j, another country's, as typed",
    (typed) => {
      expect(readPhone(` ${typed} `)).toBe(typed);
    },
  );

  it.each([
    "",
    "555-0134",
    "619 555 01345",
    "1619555013",
    "+1 619 555 013",
    "+1 619 555 01345",
    "+1",
    "+44 12",
    "26195550134",
    "619+5550134",
    "++16195550134",
    "619 555 0134 x2",
    "call me",
    "0412 345 678",
  ])("refuses %j", (typed) => {
    expect(readPhone(typed)).toBeNull();
  });
});

describe("showing a saved number", () => {
  it("gives the standard form, and leaves what can't be read", () => {
    expect(formatPhone("619.555.0134")).toBe(STANDARD);
    expect(formatPhone("555-0143")).toBe("555-0143");
    expect(formatPhone(null)).toBeNull();
  });

  it("links a call to the digits and the +", () => {
    expect(telHref("619.555.0134")).toBe("tel:+16195550134");
    expect(telHref("+44 20 7946 0958")).toBe("tel:+442079460958");
  });

  it("finds a number by its digits written any way", () => {
    for (const search of ["6195550134", "619.555", "(619) 555", STANDARD]) {
      expect(phoneMatches(STANDARD, search), search).toBe(true);
    }
    for (const search of ["61", "620", "pat 619", ""]) {
      expect(phoneMatches(STANDARD, search), search).toBe(false);
    }
  });
});

/** A field being typed in: what the browser does, then what the helper makes of it. */
function field(start = "", at = start.length) {
  let state = { value: start, caret: at };
  const change = (value: string, caret: number, inputType: string) => {
    state = typePhone({ value, caret }, state.value, inputType);
  };
  const self = {
    type(text: string) {
      for (const c of text) {
        const { value, caret } = state;
        change(
          value.slice(0, caret) + c + value.slice(caret),
          caret + 1,
          "insertText",
        );
      }
      return self;
    },
    backspace(times = 1) {
      for (let i = 0; i < times; i++) {
        const { value, caret } = state;
        if (!caret) break;
        change(
          value.slice(0, caret - 1) + value.slice(caret),
          caret - 1,
          "deleteContentBackward",
        );
      }
      return self;
    },
    del() {
      const { value, caret } = state;
      change(
        value.slice(0, caret) + value.slice(caret + 1),
        caret,
        "deleteContentForward",
      );
      return self;
    },
    paste(text: string) {
      change(text, text.length, "insertFromPaste");
      return self;
    },
    caret(at: number) {
      state = { ...state, caret: at };
      return self;
    },
    get value() {
      return state.value;
    },
    get at() {
      return state.caret;
    },
  };
  return self;
}

describe("typing a number", () => {
  it.each([
    ["6", "+1 (6"],
    ["619", "+1 (619"],
    ["6195", "+1 (619) 5"],
    ["6195550", "+1 (619) 555-0"],
    ["6195550134", STANDARD],
    ["1 619 555 0134", STANDARD],
    ["+1 619 555 0134", STANDARD],
    ["(619) 555-0134", STANDARD],
    ["619-555-0134", STANDARD],
    ["+44 20 7946 0958", "+44 20 7946 0958"],
    ["+", "+"],
    ["1", "1"],
    ["call", "call"],
  ])("types %j as %j, with the caret at the end", (typed, shown) => {
    const f = field().type(typed);
    expect(f.value).toBe(shown);
    expect(f.at).toBe(shown.length);
  });

  it("leaves another country's number written with a leading 0 as typed", () => {
    for (const number of ["020 7946 0958", "0412 345 678"]) {
      expect(field().type(number).value).toBe(number);
      expect(field().paste(number).value).toBe(number);
    }
    expect(readPhone("020 794 6095")).toBeNull();
  });

  it("formats a paste or an autofill", () => {
    expect(field().paste("619.555.0134").value).toBe(STANDARD);
    expect(field().paste("+16195550134").value).toBe(STANDARD);
  });

  it("never drops digits past ten", () => {
    expect(field(STANDARD).type("9").value).toBe(`${STANDARD}9`);
    expect(field().paste("44 20 7946 0958").value).toBe("44 20 7946 0958");
  });

  // Where the caret is put, then one Backspace and one digit.
  it.each([
    [11, "7", "+1 (619) 575-0134"],
    [8, "8", "+1 (618) 555-0134"],
    [9, "8", "+1 (618) 555-0134"],
    [13, "9", "+1 (619) 559-0134"],
  ])(
    "edits in the middle at %i and keeps the caret there",
    (at, digit, then) => {
      expect(field(STANDARD, at).backspace().type(digit).value).toBe(then);
    },
  );

  it("deletes forward past a separator", () => {
    expect(field(STANDARD, 7).del().value).toBe("+1 (619) 550-134");
    expect(field(STANDARD, 3).del().value).toBe("+1 (195) 550-134");
  });

  it.each([1, 2, 3, 4])("leaves the +1 alone at %i", (at) => {
    expect(field(STANDARD, at).backspace().value).toBe(STANDARD);
  });

  it("empties to nothing, with no lone +1", () => {
    const f = field().type("6195550134").backspace(10);
    expect(f.value).toBe("");
    expect(field(STANDARD).paste("").value).toBe("");
  });
});
