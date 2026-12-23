// What a task's form is made of, shared by the server and the form screens.
// Nothing here reads the database or the request, so the browser can import it.

/** The kinds of question a form can ask, in the order the Type select lists them. */
export const QUESTION_KINDS = [
  "short",
  "paragraph",
  "choice",
  "checkboxes",
  "dropdown",
  "date",
  "file",
] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export const KIND_LABELS: Record<QuestionKind, string> = {
  short: "Short answer",
  paragraph: "Paragraph",
  choice: "Multiple choice",
  checkboxes: "Checkboxes",
  dropdown: "Dropdown",
  date: "Date",
  file: "File upload",
};

/** True for the kinds whose answer is one of the question's own options. */
export function hasOptions(kind: string): boolean {
  return kind === "choice" || kind === "checkboxes" || kind === "dropdown";
}

export const MAX_OPTIONS = 50;
export const MAX_QUESTIONS = 100;
export const MAX_SECTIONS = 50;
export const MAX_SHORT = 500;
export const MAX_PARAGRAPH = 5000;
export const MAX_FILE_NAME = 200;

/** Where an option sends the member instead of a section: the end of the form. */
export const SUBMIT = "submit";

export type FormOption = {
  label: string;
  /** The section picking it goes to, or SUBMIT; unset when it doesn't branch. */
  goTo?: string;
};

export type FormSection = {
  id: string;
  /** Empty when it has none. */
  title: string;
  /** Shown under the title; empty when it has none. */
  description: string;
  /** The section after this one, or null to submit the form. */
  nextSectionId: string | null;
};

export type FormQuestion = {
  id: string;
  /** The section it's in; null on a form without sections. */
  sectionId: string | null;
  kind: QuestionKind;
  label: string;
  /** Shown under the question's label; empty for none. */
  help: string;
  required: boolean;
  /** The choices, in order, for the kinds that have them. */
  options: FormOption[];
};

/** An uploaded file: its name stays in the answers after the file is deleted. */
export type FileAnswer = { fileId: string; name: string };
/** One answer: text for most questions, the ticked options for checkboxes. */
export type Answer = string | string[] | FileAnswer;
/** A member's answers, by question id. */
export type Answers = Record<string, Answer>;

/** How a question's help text and choices are stored in its one jsonb column. */
export type StoredOptions = {
  help?: string;
  choices?: FormOption[];
} | null;

/** The help text and choices read back from what is stored. */
export function readOptions(stored: unknown): {
  help: string;
  options: FormOption[];
} {
  const value = (stored ?? {}) as {
    help?: unknown;
    choices?: { label?: unknown; goTo?: unknown }[];
  };
  return {
    help: typeof value.help === "string" ? value.help : "",
    options: Array.isArray(value.choices)
      ? value.choices.flatMap((c) =>
          typeof c?.label === "string"
            ? [
                {
                  label: c.label,
                  ...(typeof c.goTo === "string" ? { goTo: c.goTo } : {}),
                },
              ]
            : [],
        )
      : [],
  };
}

/** What gets stored for a question's help text and choices. */
export function storeOptions(
  help: string,
  options: FormOption[],
): StoredOptions {
  if (!help && options.length === 0) return null;
  return {
    ...(help ? { help } : {}),
    ...(options.length
      ? {
          choices: options.map((o) => ({
            label: o.label,
            ...(o.goTo ? { goTo: o.goTo } : {}),
          })),
        }
      : {}),
  };
}

/** True for the kinds with one answer among options, which can choose a section. */
export function canBranch(kind: string): boolean {
  return kind === "choice" || kind === "dropdown";
}

type PathSection = Pick<FormSection, "id" | "nextSectionId">;
type PathQuestion = Pick<FormQuestion, "id" | "kind" | "sectionId" | "options">;

/**
 * The sections a member goes through with these answers, in order, from the
 * first. The last answered question in a section that goes somewhere decides
 * what comes after it; with none, the section does. The path only ever moves
 * forward.
 */
export function pathOf<S extends PathSection>(
  sections: S[],
  questions: PathQuestion[],
  answers: Answers,
): S[] {
  const path: S[] = [];
  let at = 0;
  while (at < sections.length) {
    const section = sections[at]!;
    path.push(section);
    let next = section.nextSectionId ?? SUBMIT;
    for (const q of questions) {
      if (q.sectionId !== section.id || !canBranch(q.kind)) continue;
      next = q.options.find((o) => o.label === answers[q.id])?.goTo ?? next;
    }
    const to = sections.findIndex((s) => s.id === next);
    if (to <= at) break;
    at = to;
  }
  return path;
}

/** The questions a member is asked with these answers: all, without sections. */
export function askedQuestions<Q extends PathQuestion>(
  sections: PathSection[],
  questions: Q[],
  answers: Answers,
): Q[] {
  if (sections.length === 0) return questions;
  const path = new Set(pathOf(sections, questions, answers).map((s) => s.id));
  return questions.filter((q) => q.sectionId && path.has(q.sectionId));
}

export type Loop = {
  message: string;
  /** The section it's in and, for a branch, the question and option; from 0. */
  section: number;
  question?: number;
  option?: number;
};

/** Every place a form would go back to the same or an earlier section. */
export function findLoops(
  sections: PathSection[],
  questions: Pick<FormQuestion, "kind" | "sectionId" | "options">[],
): Loop[] {
  const order = new Map(sections.map((s, i) => [s.id, i]));
  const found: Loop[] = [];
  const check = (
    section: number,
    to: string | null | undefined,
    where: { question?: number; option?: number } = {},
  ) => {
    const target = to ? order.get(to) : undefined;
    if (target === undefined || target > section) return;
    found.push({
      message: `Section ${section + 1} can't go back to section ${target + 1}. Choose a later section or Submit form.`,
      section,
      ...where,
    });
  };
  sections.forEach((s, i) => check(i, s.nextSectionId));
  questions.forEach((q, question) => {
    const section = q.sectionId ? order.get(q.sectionId) : undefined;
    if (section === undefined || !canBranch(q.kind)) return;
    q.options.forEach((o, option) =>
      check(section, o.goTo, { question, option }),
    );
  });
  return found;
}

/** True when a question's answer is a list (the ticked boxes) rather than text. */
export function answersAsList(kind: string): boolean {
  return kind === "checkboxes";
}

export function isFileAnswer(answer: unknown): answer is FileAnswer {
  const file = answer as Partial<FileAnswer> | null | undefined;
  return typeof file?.fileId === "string" && typeof file.name === "string";
}

/** The files among a member's answers. */
export function fileAnswersOf(answers: Answers): FileAnswer[] {
  return Object.values(answers).filter(isFileAnswer);
}

/** The shape of a question's answers: the ticked boxes, a day, a file, or text. */
export function answerShape(kind: string): "list" | "day" | "file" | "text" {
  if (answersAsList(kind)) return "list";
  if (kind === "file") return "file";
  return kind === "date" ? "day" : "text";
}

/** True when an answer says nothing: no text, no box ticked, or no file. */
export function isEmptyAnswer(answer: unknown): boolean {
  if (isFileAnswer(answer)) return false;
  if (Array.isArray(answer)) return answer.length === 0;
  return typeof answer !== "string" || answer.trim() === "";
}

/** "2028-05-20" is a day that exists. */
export function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text
  );
}

/**
 * The answer to keep for a question from what was sent, or null when it says
 * nothing or doesn't fit the question (an option the question no longer has,
 * a date that isn't one): such an answer counts as left empty.
 */
export function cleanAnswer(
  question: { kind: string; options: { label: string }[] },
  sent: unknown,
): Answer | null {
  const labels = new Set(question.options.map((o) => o.label));
  if (answersAsList(question.kind)) {
    if (!Array.isArray(sent)) return null;
    const ticked = question.options
      .map((o) => o.label)
      .filter((label) => sent.includes(label));
    return ticked.length ? ticked : null;
  }
  if (question.kind === "file") {
    return isFileAnswer(sent) ? { fileId: sent.fileId, name: sent.name } : null;
  }
  if (typeof sent !== "string") return null;
  const text = sent.trim();
  if (!text) return null;
  if (question.kind === "choice" || question.kind === "dropdown") {
    return labels.has(text) ? text : null;
  }
  if (question.kind === "date") return isDay(text) ? text : null;
  return text.slice(0, question.kind === "short" ? MAX_SHORT : MAX_PARAGRAPH);
}
