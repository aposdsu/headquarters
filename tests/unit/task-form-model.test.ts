import { expect, it } from "vitest";
import {
  answerShape,
  askedQuestions,
  cleanAnswer,
  fileAnswersOf,
  findLoops,
  isDay,
  isEmptyAnswer,
  pathOf,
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
  expect(answerShape("file")).toBe("file");
  for (const kind of ["short", "paragraph", "choice", "dropdown"]) {
    expect(answerShape(kind), kind).toBe("text");
  }
});

// Three sections in a row; the choice in the first can skip to the third or
// send the form.
const SECTIONS = [
  { id: "a", nextSectionId: "b" },
  { id: "b", nextSectionId: "c" },
  { id: "c", nextSectionId: null },
];
const branch = (id: string, sectionId: string, kind = "choice") => ({
  id,
  sectionId,
  kind: kind as "choice",
  options: [
    { label: "Skip", goTo: "c" },
    { label: "Stop", goTo: "submit" },
    { label: "Stay" },
  ],
});
const ids = (sections: { id: string }[]) => sections.map((s) => s.id).join("");

it("keeps where a choice goes through storing and reading", () => {
  const options = [{ label: "S", goTo: "c" }, { label: "M" }];
  expect(readOptions(storeOptions("", options)).options).toEqual(options);
});

it("goes section by section unless a picked option goes somewhere", () => {
  const questions = [branch("q", "a")];
  expect(ids(pathOf(SECTIONS, questions, {}))).toBe("abc");
  expect(ids(pathOf(SECTIONS, questions, { q: "Stay" }))).toBe("abc");
  expect(ids(pathOf(SECTIONS, questions, { q: "Skip" }))).toBe("ac");
  expect(ids(pathOf(SECTIONS, questions, { q: "Stop" }))).toBe("a");
});

it("lets the last answered branch in a section decide", () => {
  const questions = [branch("q", "a"), branch("r", "a", "dropdown")];
  expect(ids(pathOf(SECTIONS, questions, { q: "Skip", r: "Stop" }))).toBe("a");
  expect(ids(pathOf(SECTIONS, questions, { q: "Skip", r: "Stay" }))).toBe("ac");
});

it("ignores a branch in a skipped section and one on a kind that can't branch", () => {
  expect(
    ids(
      pathOf(SECTIONS, [branch("q", "a"), branch("r", "b")], {
        q: "Skip",
        r: "Stop",
      }),
    ),
  ).toBe("ac");
  expect(
    ids(pathOf(SECTIONS, [branch("q", "a", "short")], { q: "Stop" })),
  ).toBe("abc");
});

it("ends rather than goes round when a section names an earlier one", () => {
  const looped = [SECTIONS[0]!, { id: "b", nextSectionId: "a" }];
  expect(ids(pathOf(looped, [], {}))).toBe("ab");
});

it("asks only the questions on the path, and all of them without sections", () => {
  const questions = [branch("q", "a"), branch("r", "b"), branch("s", "c")];
  expect(
    askedQuestions(SECTIONS, questions, { q: "Skip" }).map((q) => q.id),
  ).toEqual(["q", "s"]);
  expect(askedQuestions([], questions, { q: "Skip" })).toEqual(questions);
});

it("finds every section and option that goes back, and nothing going on", () => {
  expect(findLoops(SECTIONS, [branch("q", "a")])).toEqual([]);
  const back = [
    { id: "a", nextSectionId: "a" },
    { id: "b", nextSectionId: "c" },
    { id: "c", nextSectionId: null },
  ];
  expect(findLoops(back, [branch("q", "b"), branch("r", "c")])).toEqual([
    {
      message:
        "Section 1 can't go back to section 1. Choose a later section or Submit form.",
      section: 0,
    },
    {
      message:
        "Section 3 can't go back to section 3. Choose a later section or Submit form.",
      section: 2,
      question: 1,
      option: 0,
    },
  ]);
});

it("keeps a file answer's id and name, and nothing else sent with it", () => {
  const question = { kind: "file", options: [] };
  const file = { fileId: "f1", name: "transcript.pdf" };
  expect(cleanAnswer(question, { ...file, deleted: true })).toEqual(file);
  expect(cleanAnswer(question, "transcript.pdf")).toBeNull();
  expect(cleanAnswer({ kind: "short", options: [] }, file)).toBeNull();
  expect(isEmptyAnswer(file)).toBe(false);
  expect(fileAnswersOf({ a: "text", b: ["Mon"], c: file })).toEqual([file]);
});
