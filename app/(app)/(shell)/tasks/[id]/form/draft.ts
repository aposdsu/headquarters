import {
  canBranch,
  hasOptions,
  SUBMIT,
  type FormOption,
  type FormQuestion,
  type FormSection,
  type QuestionKind,
} from "@/server/task-form-model";

// What the form editor holds until "Save form": one list of boxes, sections
// and questions together, in the order shown. A question belongs to the last
// section before it, so moving it past a section's box changes its section and
// deleting a section leaves its questions in the one before. The first box is
// always section 1, shown once there's a second.

/** "Next section": whichever section follows, however the boxes move. */
export const NEXT = "next";

export type OptionDraft = {
  key: string;
  label: string;
  /** NEXT, SUBMIT or a section's key; used while the question branches. */
  goTo: string;
};

export type QuestionDraft = {
  type: "question";
  /** Names the box on this screen; saved questions use their own id. */
  key: string;
  /** Set for a question that is already saved, so its answers stay with it. */
  id?: string;
  kind: QuestionKind;
  label: string;
  help: string;
  required: boolean;
  /** "Go to a section based on the answer". */
  branch: boolean;
  options: OptionDraft[];
};

export type SectionDraft = {
  type: "section";
  /** Its saved id, chosen here for a new one. */
  key: string;
  title: string;
  description: string;
  /** NEXT, SUBMIT or a section's key. */
  next: string;
};

export type Item = QuestionDraft | SectionDraft;

export const newSection = (): SectionDraft => ({
  type: "section",
  key: crypto.randomUUID(),
  title: "",
  description: "",
  next: NEXT,
});

export const newQuestion = (): QuestionDraft => ({
  type: "question",
  key: crypto.randomUUID(),
  kind: "short",
  label: "",
  help: "",
  required: false,
  branch: false,
  options: [],
});

export const sectionsOf = (items: Item[]) =>
  items.filter((x): x is SectionDraft => x.type === "section");

export const questionsOf = (items: Item[]) =>
  items.filter((x): x is QuestionDraft => x.type === "question");

/** A saved form as the editor's boxes. */
export function itemsOf(form: {
  sections: FormSection[];
  questions: FormQuestion[];
}): Item[] {
  const { sections, questions } = form;
  /** The section after this one reads as "next"; so does submitting after the last. */
  const choice = (target: string | null, at: number) => {
    const following = sections[at + 1]?.id ?? SUBMIT;
    return (target ?? SUBMIT) === following ? NEXT : (target ?? SUBMIT);
  };
  const draft = (q: FormQuestion, at: number): QuestionDraft => ({
    type: "question",
    key: q.id,
    id: q.id,
    kind: q.kind,
    label: q.label,
    help: q.help,
    required: q.required,
    branch: q.options.some((o) => o.goTo),
    options: q.options.map((o, i) => ({
      key: `${q.id}:${i}`,
      label: o.label,
      // An option that doesn't branch goes on as its section does.
      goTo: choice(o.goTo ?? sections[at]?.nextSectionId ?? null, at),
    })),
  });
  if (!sections.length) {
    return [newSection(), ...questions.map((q) => draft(q, 0))];
  }
  return sections.flatMap((s, at) => [
    {
      type: "section" as const,
      key: s.id,
      title: s.title,
      description: s.description,
      next: choice(s.nextSectionId, at),
    },
    ...questions.filter((q) => q.sectionId === s.id).map((q) => draft(q, at)),
  ]);
}

/** The boxes as the form to save; a lone section is a form without sections. */
export function formOf(items: Item[]) {
  const sections = sectionsOf(items);
  const sectioned = sections.length > 1;
  const target = (choice: string, at: number): string =>
    choice === NEXT ? (sections[at + 1]?.key ?? SUBMIT) : choice;
  let at = -1;
  const questions = items.flatMap((x) => {
    if (x.type === "section") {
      at += 1;
      return [];
    }
    const branches = sectioned && x.branch && canBranch(x.kind);
    return [
      {
        id: x.id,
        sectionId: sectioned ? sections[at]!.key : null,
        kind: x.kind,
        label: x.label,
        help: x.help,
        required: x.required,
        options: hasOptions(x.kind)
          ? x.options.map((o): FormOption => ({
              label: o.label,
              ...(branches ? { goTo: target(o.goTo, at) } : {}),
            }))
          : [],
      },
    ];
  });
  return {
    sections: sectioned
      ? sections.map((s, i) => {
          const to = target(s.next, i);
          return {
            id: s.key,
            title: s.title,
            description: s.description,
            nextSectionId: to === SUBMIT ? null : to,
          };
        })
      : [],
    questions,
  };
}

/** What tells a box apart from the others: a question's type and title. */
export const itemName = (item: Item) =>
  item.type === "question" && item.label.trim()
    ? `${item.kind} ${item.label.trim()}`
    : "";

/**
 * Boxes put together from two versions of a form: a section comes first, and
 * what went to a section that's gone goes to the next one.
 */
export function mended(items: Item[]): Item[] {
  const at = items.findIndex((x) => x.type === "section");
  const first = at < 0 ? newSection() : items[at]!;
  const ordered = [first, ...items.filter((x) => x !== first)];
  const keys = new Set(sectionsOf(ordered).map((s) => s.key));
  const there = (choice: string) =>
    choice === SUBMIT || keys.has(choice) ? choice : NEXT;
  return ordered.map((x) =>
    x.type === "section"
      ? { ...x, next: there(x.next) }
      : {
          ...x,
          options: x.options.map((o) => ({ ...o, goTo: there(o.goTo) })),
        },
  );
}

export type PreviewOption = FormOption & { unfilled?: boolean };

/**
 * The boxes as members would see the form once saved: text trimmed and repeated
 * options left out. An option not filled in yet is named by its place, and a
 * question not saved yet goes by its box's key.
 */
export function previewOf(items: Item[]): {
  sections: FormSection[];
  questions: FormQuestion[];
} {
  const form = formOf(items);
  const keys = questionsOf(items).map((q) => q.key);
  return {
    sections: form.sections.map((s) => ({
      ...s,
      title: s.title.trim(),
      description: s.description.trim(),
    })),
    questions: form.questions.map((q, i) => ({
      ...q,
      id: keys[i]!,
      label: q.label.trim(),
      help: q.help.trim(),
      options: [
        ...new Map(
          q.options
            .map((o, at): PreviewOption => {
              const label = o.label.trim();
              return label
                ? { ...o, label }
                : { ...o, label: `Option ${at + 1}`, unfilled: true };
            })
            .map((o) => [o.label, o]),
        ).values(),
      ],
    })),
  };
}

/** Takes a section out: what went to it goes to the next section instead. */
export function withoutSection(items: Item[], key: string): Item[] {
  const moved = (choice: string) => (choice === key ? NEXT : choice);
  return items
    .filter((x) => x.key !== key)
    .map((x) =>
      x.type === "section"
        ? { ...x, next: moved(x.next) }
        : {
            ...x,
            options: x.options.map((o) => ({ ...o, goTo: moved(o.goTo) })),
          },
    );
}
