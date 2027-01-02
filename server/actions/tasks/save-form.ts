import { randomUUID } from "node:crypto";
import { and, eq, inArray, ne, notInArray } from "drizzle-orm";
import { z } from "zod";
import { now } from "../../clock.ts";
import { type Database } from "../../db/index.ts";
import {
  members,
  taskFormSections,
  taskQuestions,
  taskSubmissions,
  tasks,
} from "../../db/schema.ts";
import { can } from "../../permissions/check.ts";
import {
  answerShape,
  canBranch,
  fileAnswersOf,
  findLoops,
  hasOptions,
  isFileAnswer,
  MAX_OPTIONS,
  MAX_QUESTIONS,
  MAX_SECTIONS,
  QUESTION_KINDS,
  storeOptions,
  SUBMIT,
  type Answers,
} from "../../task-form-model.ts";
import {
  DELETE_UPLOADS,
  deleteUploads,
  readUploads,
  UPLOAD_DELETED,
} from "../../task-uploads.ts";
import { defineAction, defineRead, InvalidInput, NotFound } from "../define.ts";
import { allIn } from "../../in-turn.ts";
import { ids } from "./task-fields.ts";

// Forms: an officer builds a task's questions, and each member the task is for
// sends their answers once, then again as often as they like until the answers
// are approved or the task closes.

export const TOO_LONG = "Keep it to 500 characters or fewer.";
const TOO_LONG_TITLE = "Keep the title to 200 characters or fewer.";
export const UPLOAD_AGAIN = "The app no longer has this file. Choose it again.";

const sectionInput = z.object({
  // Chosen by the editor, so questions and branches can name a new section.
  id: z.uuid(),
  title: z.string().trim().max(200, TOO_LONG_TITLE).default(""),
  description: z.string().trim().max(500, TOO_LONG).default(""),
  // Null submits the form after it.
  nextSectionId: z.uuid().nullable(),
});

const questionInput = z.object({
  // A question that already exists keeps its id, and so the answers to it.
  id: z.uuid().optional(),
  // Needed on a form with sections, and unused on one without.
  sectionId: z.uuid().nullable().optional(),
  kind: z.enum(QUESTION_KINDS),
  // Checked in `run`, where the question's number is known.
  label: z.string().trim().max(500, TOO_LONG),
  help: z.string().trim().max(500, TOO_LONG).default(""),
  required: z.boolean().default(false),
  options: z
    .array(
      z.object({
        label: z.string().trim().max(200, TOO_LONG),
        // The section picking it goes to, or the end of the form.
        goTo: z.union([z.uuid(), z.literal(SUBMIT)]).optional(),
      }),
    )
    .max(MAX_OPTIONS)
    .default([]),
});

type FormInput = {
  sections: z.output<typeof sectionInput>[];
  questions: z.output<typeof questionInput>[];
};

/** Refuses a question or a branch that names a section the form doesn't have. */
function checkSectionsNamed({ sections, questions }: FormInput) {
  if (!sections.length) return;
  const listed = new Set(sections.map((s) => s.id));
  const named = [
    ...sections.flatMap((s) => s.nextSectionId ?? []),
    ...questions.map((q) => q.sectionId ?? ""),
    ...questions.flatMap((q) =>
      canBranch(q.kind)
        ? q.options.flatMap((o) => (o.goTo && o.goTo !== SUBMIT ? o.goTo : []))
        : [],
    ),
  ];
  if (listed.size < sections.length || named.some((id) => !listed.has(id))) {
    throw new NotFound("That section");
  }
}

/** Writes a form's sections in order, keeping the ids of those already saved. */
async function saveSections(
  tx: Database,
  taskId: string,
  sections: FormInput["sections"],
) {
  if (!sections.length) return;
  // An id taken by another task's form never changes that form.
  const [taken] = await tx
    .select({ id: taskFormSections.id })
    .from(taskFormSections)
    .where(
      and(
        inArray(
          taskFormSections.id,
          sections.map((s) => s.id),
        ),
        ne(taskFormSections.taskId, taskId),
      ),
    );
  if (taken) throw new NotFound("That section");
  // Last first, so the later section each one names is already there.
  for (const [position, s] of [...sections.entries()].reverse()) {
    const row = {
      position,
      title: s.title || null,
      description: s.description || null,
      nextSectionId: s.nextSectionId,
    };
    await tx
      .insert(taskFormSections)
      .values({ id: s.id, taskId, ...row })
      .onConflictDoUpdate({ target: taskFormSections.id, set: row });
  }
}

/** The question rows' fields for what an officer sent. */
function questionColumns(
  q: z.output<typeof questionInput>,
  position: number,
  sectioned: boolean,
) {
  const branches = sectioned && canBranch(q.kind);
  const options = [
    ...new Map(
      q.options
        .filter((o) => o.label)
        .map((o) => [o.label, branches ? o : { label: o.label }]),
    ).values(),
  ];
  return {
    sectionId: sectioned ? (q.sectionId ?? null) : null,
    position,
    kind: q.kind,
    label: q.label,
    required: q.required,
    options: storeOptions(q.help, hasOptions(q.kind) ? options : []),
  };
}

const formInput = z.object({
  taskId: z.uuid(),
  sections: z.array(sectionInput).max(MAX_SECTIONS).default([]),
  questions: z.array(questionInput).max(MAX_QUESTIONS),
});

/** The task whose form this is, refusing one that isn't done by a form. */
async function formTask(db: Database, id: string, lock = false) {
  const found = db
    .select({ id: tasks.id, title: tasks.title, how: tasks.how })
    .from(tasks)
    .where(eq(tasks.id, id));
  const [task] = await (lock ? found.for("no key update") : found);
  if (task?.how !== "form") throw new NotFound("That form");
  return task;
}

/**
 * The saved questions a new version of the form takes answers from: those it
 * leaves out, and those whose kind now wants a different shape of answer (text
 * becoming checkboxes or a date).
 */
function questionsLosingAnswers(
  saved: (typeof taskQuestions.$inferSelect)[],
  questions: FormInput["questions"],
) {
  const kinds = new Map(questions.map((q) => [q.id, q.kind]));
  return saved
    .filter((q) => {
      const kind = kinds.get(q.id);
      return !kind || answerShape(kind) !== answerShape(q.kind);
    })
    .map((q) => ({
      ...q,
      change: kinds.has(q.id) ? ("type" as const) : ("removed" as const),
    }));
}

/**
 * What saving a changed form would remove, for the editor's confirmation: each
 * question members have answered that would lose those answers, as saved now.
 */
export const describeFormChange = defineRead({
  input: formInput,
  permission: "create-tasks",
  feature: "form-builder",
  run: async ({ db, input }) => {
    const task = await formTask(db, input.taskId);
    const [saved, submissions] = await allIn(db, [
      async () =>
        db
          .select()
          .from(taskQuestions)
          .where(eq(taskQuestions.taskId, task.id))
          .orderBy(taskQuestions.position),
      async () =>
        db
          .select({ answers: taskSubmissions.answers })
          .from(taskSubmissions)
          .where(eq(taskSubmissions.taskId, task.id)),
    ]);
    const sent = submissions.map((s) => s.answers as Answers);
    const uploads = await readUploads(db, sent);
    const removed = questionsLosingAnswers(saved, input.questions)
      .map(({ id, label, change }) => {
        const answers = sent.flatMap((all) => (id in all ? [all[id]!] : []));
        return {
          id,
          label,
          change,
          answers: answers.length,
          files: answers.filter(
            (a) => isFileAnswer(a) && uploads.get(a.fileId)?.deletedAt === null,
          ).length,
        };
      })
      .filter((q) => q.answers > 0);
    return { removed };
  },
});

export const saveForm = defineAction({
  name: "tasks.save-form",
  input: formInput.extend({
    // The questions the officer was asked about, whose answers may go.
    removesAnswers: z.array(z.uuid()).max(MAX_QUESTIONS).default([]),
    // Left as it is when it isn't sent.
    deleteUploads: z.enum(DELETE_UPLOADS).optional(),
  }),
  permission: "create-tasks",
  feature: "form-builder",
  run: async ({ tx, actor, input }) => {
    // Waits for answers being sent, and makes new ones wait, so none is stored
    // against the form as it was.
    const task = await formTask(tx, input.taskId, true);

    checkSectionsNamed(input);

    // Every refusal at once, so the editor can show them all.
    const problems: Record<string, string[]> = {};
    input.questions.forEach((q, i) => {
      if (!q.label) {
        problems[`questions.${i}.label`] = [`Give question ${i + 1} a title.`];
      }
      if (hasOptions(q.kind) && !q.options.some((o) => o.label)) {
        problems[`questions.${i}.options`] = [
          `Add at least one option to question ${i + 1}.`,
        ];
      }
    });
    const loops = findLoops(
      input.sections,
      input.questions.map((q) => ({ ...q, sectionId: q.sectionId ?? null })),
    );
    for (const { section, question, message } of loops) {
      const field =
        question === undefined
          ? `sections.${section}.nextSectionId`
          : `questions.${question}.goTo`;
      problems[field] = [...(problems[field] ?? []), message];
    }
    const [first] = Object.entries(problems);
    if (first) throw new InvalidInput(first[0], first[1][0], problems);

    const saved = await tx
      .select()
      .from(taskQuestions)
      .where(eq(taskQuestions.taskId, task.id));
    // Answers go with a question that's removed or reshaped, and so do the files
    // that answered it. Locked, so an approval meanwhile doesn't delete the same
    // files.
    const losing = new Set(
      questionsLosingAnswers(saved, input.questions).map((q) => q.id),
    );
    const submissions = losing.size
      ? (
          await tx
            .select({
              memberId: taskSubmissions.memberId,
              answers: taskSubmissions.answers,
            })
            .from(taskSubmissions)
            .where(eq(taskSubmissions.taskId, task.id))
            .for("update")
        ).filter((s) =>
          Object.keys(s.answers as Answers).some((id) => losing.has(id)),
        )
      : [];
    const unasked = [...losing].filter(
      (id) => !input.removesAnswers.includes(id),
    );
    if (
      submissions.some((s) =>
        unasked.some((id) => id in (s.answers as Answers)),
      )
    ) {
      // The editor asks when it's refused this way, so nobody reads the message.
      throw new InvalidInput(
        "removesAnswers",
        "Members have answered a question this removes or changes.",
      );
    }

    const had = new Map(saved.map((q) => [q.id, q]));
    const used = new Set<string>();
    const rows = input.questions.map((q, position) => {
      const id = q.id && had.has(q.id) && !used.has(q.id) ? q.id : randomUUID();
      used.add(id);
      return {
        id,
        taskId: task.id,
        ...questionColumns(q, position, input.sections.length > 0),
      };
    });

    if (input.deleteUploads) {
      await tx
        .update(tasks)
        .set({ deleteUploads: input.deleteUploads })
        .where(eq(tasks.id, task.id));
    }

    await saveSections(tx, task.id, input.sections);

    const removed = saved.filter((q) => !used.has(q.id)).map((q) => q.id);
    if (removed.length) {
      await tx.delete(taskQuestions).where(inArray(taskQuestions.id, removed));
    }
    for (const row of rows) {
      await tx
        .insert(taskQuestions)
        .values(row)
        .onConflictDoUpdate({
          target: taskQuestions.id,
          set: {
            sectionId: row.sectionId,
            position: row.position,
            kind: row.kind,
            label: row.label,
            required: row.required,
            options: row.options,
          },
        });
    }

    // Only once the questions have moved: a section takes those left in it.
    await tx.delete(taskFormSections).where(
      and(
        eq(taskFormSections.taskId, task.id),
        notInArray(
          taskFormSections.id,
          input.sections.map((s) => s.id),
        ),
      ),
    );

    for (const s of submissions) {
      const answers = s.answers as Answers;
      const kept = Object.fromEntries(
        Object.entries(answers).filter(([id]) => !losing.has(id)),
      );
      await tx
        .update(taskSubmissions)
        .set({ answers: kept })
        .where(
          and(
            eq(taskSubmissions.taskId, task.id),
            eq(taskSubmissions.memberId, s.memberId),
          ),
        );
      const still = new Set(fileAnswersOf(kept).map((f) => f.fileId));
      await deleteUploads(
        tx,
        fileAnswersOf(answers)
          .map((f) => f.fileId)
          .filter((id) => !still.has(id)),
        actor.memberId,
        UPLOAD_DELETED.unused,
      );
    }
    return { id: task.id, title: task.title };
  },
  audit: (_input, task) => ({
    summary: "Changed a task's form",
    recordType: "task",
    recordId: task.id,
    recordName: task.title,
  }),
});
