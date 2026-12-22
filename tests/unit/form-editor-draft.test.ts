import { expect, it } from "vitest";
import {
  formOf,
  itemsOf,
  newQuestion,
  newSection,
  NEXT,
  previewOf,
  withoutSection,
  type Item,
} from "../../app/(app)/(shell)/tasks/[id]/form/draft.ts";
import type { FormQuestion } from "../../server/task-form-model.ts";

const choice = (
  id: string,
  sectionId: string | null,
  goTo: (string | undefined)[],
): FormQuestion => ({
  id,
  sectionId,
  kind: "choice",
  label: id,
  help: "",
  required: false,
  options: goTo.map((to, i) => ({
    label: `${id}${i}`,
    ...(to ? { goTo: to } : {}),
  })),
});

const FORM = {
  sections: [
    {
      id: "a",
      title: "Start",
      description: "Read this first.",
      nextSectionId: "b",
    },
    { id: "b", title: "Fall", description: "", nextSectionId: null },
    { id: "c", title: "Spring", description: "", nextSectionId: null },
  ],
  questions: [choice("q", "a", ["b", "c", "submit"]), choice("r", "c", [])],
};

const goTo = (items: Item[], key: string) =>
  items.flatMap((x) =>
    x.type === "question" && x.key === key ? x.options.map((o) => o.goTo) : [],
  );

it("opens a saved form and saves it back unchanged", () => {
  expect(formOf(itemsOf(FORM))).toEqual(FORM);
});

it("reads the section that follows as the next section, wherever that ends up", () => {
  const items = itemsOf(FORM);
  expect(goTo(items, "q")).toEqual([NEXT, "c", "submit"]);
  const added = newSection();
  // A section put straight after the first is what "next" means now.
  const at = items.findIndex((x) => x.key === "b");
  const saved = formOf([...items.slice(0, at), added, ...items.slice(at)]);
  expect(saved.sections[0]!.nextSectionId).toBe(added.key);
  expect(saved.questions[0]!.options.map((o) => o.goTo)).toEqual([
    added.key,
    "c",
    "submit",
  ]);
});

it("leaves a form with one section without any, and drops its branches", () => {
  const question = { ...newQuestion(), kind: "choice" as const, branch: true };
  question.options = [{ key: "o", label: "S", goTo: "submit" }];
  const saved = formOf([newSection(), question]);
  expect(saved.sections).toEqual([]);
  expect(saved.questions[0]).toMatchObject({
    sectionId: null,
    options: [{ label: "S" }],
  });
});

it("keeps a deleted section's questions in the one before, and points what went to it at the next", () => {
  const items = withoutSection(itemsOf(FORM), "c");
  expect(goTo(items, "q")).toEqual([NEXT, NEXT, "submit"]);
  const saved = formOf(items);
  expect(saved.sections.map((s) => s.id)).toEqual(["a", "b"]);
  expect(saved.questions.map((q) => q.sectionId)).toEqual(["a", "b"]);
});

it("previews the boxes as they would be saved, with a new question named by its box", () => {
  const added = {
    ...newQuestion(),
    kind: "dropdown" as const,
    label: " Year ",
    options: [
      { key: "1", label: " First ", goTo: NEXT },
      { key: "2", label: "", goTo: NEXT },
      { key: "3", label: "First", goTo: NEXT },
    ],
  };
  const seen = previewOf([newSection(), added]);
  expect(seen.sections).toEqual([]);
  expect(seen.questions).toEqual([
    {
      id: added.key,
      sectionId: null,
      kind: "dropdown",
      label: "Year",
      help: "",
      required: false,
      options: [{ label: "First" }, { label: "Option 2", unfilled: true }],
    },
  ]);
});
