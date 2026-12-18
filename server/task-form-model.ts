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
] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export const KIND_LABELS: Record<QuestionKind, string> = {
  short: "Short answer",
  paragraph: "Paragraph",
  choice: "Multiple choice",
  checkboxes: "Checkboxes",
  dropdown: "Dropdown",
  date: "Date",
};

/** True for the kinds whose answer is one of the question's own options. */
export function hasOptions(kind: string): boolean {
  return kind === "choice" || kind === "checkboxes" || kind === "dropdown";
}

export const MAX_OPTIONS = 50;
export const MAX_QUESTIONS = 100;
export const MAX_SHORT = 500;
export const MAX_PARAGRAPH = 5000;

export type FormQuestion = {
  id: string;
  kind: QuestionKind;
  label: string;
  /** Shown under the question's label; empty for none. */
  help: string;
  required: boolean;
  /** The choices, in order, for the kinds that have them. */
  options: { label: string }[];
};

/** One answer: text for most questions, the ticked options for checkboxes. */
export type Answer = string | string[];
/** A member's answers, by question id. */
export type Answers = Record<string, Answer>;

/** How a question's help text and choices are stored in its one jsonb column. */
export type StoredOptions = {
  help?: string;
  choices?: { label: string }[];
} | null;

/** The help text and choices read back from what is stored. */
export function readOptions(stored: unknown): {
  help: string;
  options: { label: string }[];
} {
  const value = (stored ?? {}) as {
    help?: unknown;
    choices?: { label?: unknown }[];
  };
  return {
    help: typeof value.help === "string" ? value.help : "",
    options: Array.isArray(value.choices)
      ? value.choices.flatMap((c) =>
          typeof c?.label === "string" ? [{ label: c.label }] : [],
        )
      : [],
  };
}

/** What gets stored for a question's help text and choices. */
export function storeOptions(
  help: string,
  options: { label: string }[],
): StoredOptions {
  if (!help && options.length === 0) return null;
  return {
    ...(help ? { help } : {}),
    ...(options.length
      ? { choices: options.map((o) => ({ label: o.label })) }
      : {}),
  };
}

/** True when a question's answer is a list (the ticked boxes) rather than text. */
export function answersAsList(kind: string): boolean {
  return kind === "checkboxes";
}

/** The shape of a question's answers: the ticked boxes, a day, or text. */
export function answerShape(kind: string): "list" | "day" | "text" {
  if (answersAsList(kind)) return "list";
  return kind === "date" ? "day" : "text";
}

/** True when an answer says nothing: no text, or no box ticked. */
export function isEmptyAnswer(answer: unknown): boolean {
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
  if (typeof sent !== "string") return null;
  const text = sent.trim();
  if (!text) return null;
  if (question.kind === "choice" || question.kind === "dropdown") {
    return labels.has(text) ? text : null;
  }
  if (question.kind === "date") return isDay(text) ? text : null;
  return text.slice(0, question.kind === "short" ? MAX_SHORT : MAX_PARAGRAPH);
}
