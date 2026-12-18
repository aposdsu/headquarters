import { expect, it } from "vitest";
import {
  answerShape,
  cleanAnswer,
  isDay,
  isEmptyAnswer,
  readOptions,
  storeOptions,
} from "../../server/task-form-model.ts";

const SIZE = { kind: "choice", options: [{ label: "S" }, { label: "M" }] };

it("keeps a question's help text and choices through storing and reading", () => {
  const stored = storeOptions("Pick your size.", [{ label: "S" }]);
  expect(readOptions(stored)).toEqual({
    help: "Pick your size.",
    options: [{ label: "S" }],
  });
  expect(storeOptions("", [])).toBeNull();
  expect(readOptions(null)).toEqual({ help: "", options: [] });
});

it("counts empty text, spaces and no box ticked as no answer", () => {
  for (const empty of ["", "   ", [], undefined, 4]) {
    expect(isEmptyAnswer(empty), JSON.stringify(empty)).toBe(true);
  }
  expect(isEmptyAnswer("a")).toBe(false);
  expect(isEmptyAnswer(["Mon"])).toBe(false);
});

it("accepts only days that exist", () => {
  expect(isDay("2028-02-29")).toBe(true);
  expect(isDay("2027-02-29")).toBe(false);
  expect(isDay("2028-5-20")).toBe(false);
});

it("keeps an answer that fits its question and drops one that doesn't", () => {
  expect(cleanAnswer(SIZE, " M ")).toBe("M");
  expect(cleanAnswer(SIZE, "XL")).toBeNull();
  expect(cleanAnswer({ kind: "short", options: [] }, "  Alex ")).toBe("Alex");
  expect(cleanAnswer({ kind: "date", options: [] }, "soon")).toBeNull();
  expect(cleanAnswer({ kind: "date", options: [] }, "2028-05-20")).toBe(
    "2028-05-20",
  );
  const days = {
    kind: "checkboxes",
    options: [{ label: "Mon" }, { label: "Tue" }],
  };
  expect(cleanAnswer(days, ["Tue", "Fri", "Mon"])).toEqual(["Mon", "Tue"]);
  expect(cleanAnswer(days, ["Fri"])).toBeNull();
  expect(cleanAnswer(days, "Mon")).toBeNull();
});

it("tells apart the questions whose answers are lists, days and text", () => {
  expect(answerShape("checkboxes")).toBe("list");
  expect(answerShape("date")).toBe("day");
  for (const kind of ["short", "paragraph", "choice", "dropdown"]) {
    expect(answerShape(kind), kind).toBe("text");
  }
});
