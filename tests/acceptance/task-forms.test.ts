// Acceptance tests for forms on tasks, server side. Vitest + PGlite. The screens
// are in task-forms.spec.ts; with every switch off, the pages are in
// task-forms.switches-off.spec.ts.
//
// The interface these tests build to (written before any code). The tables and
// the 'form' choice for tasks.how already exist, so there is no migration.
//   server/features/list.ts    a "form-builder" entry; featureForPath says "form-builder"
//                              for /tasks/{id}/form and /tasks/{id}/answer, and still
//                              "tasks" for /tasks/{id} and /tasks/{id}/members
//   server/actions/tasks.ts
//     createTask / updateTask  also take how: "form" and approverMemberId?: uuid | null.
//                              A form task needs the "form-builder" switch on to be made.
//                              The approver must hold "Approve form answers" (a stale pick
//                              is refused). A task saved through updateTask keeps how: "form".
//     describeFormChange(db, actor, { taskId, sections, questions }) -> data
//         { removed: [{ id, label, change: "removed" | "type", answers, files }] }, a read with saveForm's permission and switch.
//         One entry for each question that saving this would take answers from, in the order the
//         form has now, with its saved title, how many members' answers go and how many files HQ still
//         has of them (not one already deleted).
//     saveForm also takes removesAnswers: the ids of the questions the officer was asked about
//         (none when left out). A save that would remove answers to any question not on it is
//         "invalid-input" under `removesAnswers` and changes nothing.
//     saveForm(db, actor, { taskId, sections, questions })
//         permission "create-tasks", feature switch "form-builder". Replaces the task's
//         form with what is sent, also once members have answered. sections is [] here
//         (sections come with branching). questions are in the order shown:
//           { id?: uuid,                  // a question that already exists keeps its id
//             kind: "short" | "paragraph" | "choice" | "checkboxes" | "dropdown" | "date",
//             label: string,
//             required?: boolean,         // false when left out
//             options?: { label: string }[] }   // the choices, for choice, checkboxes, dropdown
//         A question with no title is refused "invalid-input" with "Give question 2 a title."
//         (its number in the form); a choice, checkboxes or dropdown question with no option
//         with "Add at least one option to question 3.". A refusal saves nothing.
//         An id left out of what is sent removes that question and the answers given to it.
//     submitForm(db, actor, { taskId, answers })
//         any member; "forbidden" when the task isn't for them, "closed" once the task has
//         closed, refused (ok: false) once their submission is approved. answers is by
//         question id: short, paragraph and date are strings (a date is "YYYY-MM-DD"),
//         choice and dropdown the chosen option's label, checkboxes an array of labels.
//         A required question left empty (missing, "", only spaces, or no box ticked) is
//         refused "invalid-input" with fieldErrors[<question id>] = ["Answer this question."]
//         for each such question. Otherwise it writes the member's one submission, replacing
//         the earlier answers, with state "submitted", and tells the task's approver
//         (and no one else) with a notification of kind "form-to-approve".
//   server/tasks.ts
//     getTaskForm(db, access, taskId) -> { questions: [{ id, kind, label, required,
//         options: [{ label }] }] } in the order saved, for the officer and the members
//         the task is for; access is what loadAccess (server/permissions/check.ts) returns
//     getOwnSubmission(db, access, taskId) -> { state, answers, submittedAt, note } | null
//         for the member in access
//
// Every action answers { ok: true, data } or { ok: false, error }.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> };

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = "2027-02-10T20:00:00Z";
const messages = (r: unknown) => JSON.stringify(r);

type Q = {
  kind: string;
  label: string;
  required?: boolean;
  options?: { label: string }[];
};

const NAME: Q = { kind: "short", label: "Full name", required: true };
const NOTES: Q = { kind: "paragraph", label: "Anything we should know" };
const SIZE: Q = {
  kind: "choice",
  label: "Shirt size",
  required: true,
  options: [{ label: "S" }, { label: "M" }, { label: "L" }],
};
const DAYS: Q = {
  kind: "checkboxes",
  label: "Days you can come",
  options: [{ label: "Mon" }, { label: "Tue" }],
};
const HOME: Q = {
  kind: "dropdown",
  label: "Home chapter",
  options: [{ label: "Alpha" }, { label: "Beta" }],
};
const GRAD: Q = { kind: "date", label: "Graduation date" };
const EVERY_KIND: Q[] = [NAME, NOTES, SIZE, DAYS, HOME, GRAD];

async function world(at: string = PINNED) {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(new Date(at));
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  for (const name of ["requirements", "tasks", "form-builder"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const actions = await load("@root/server/actions/tasks.ts");
  const tasks = await load("@root/server/tasks.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");

  const officer = await grantedOnly("create-tasks", "approve-form-answers");
  const approver = await grantedOnly("approve-form-answers");
  const who = (m: { id: string }) => ({ memberId: m.id });

  /** A task done by a form, for these members, with the form built. */
  const formTask = async (
    questions: any[] = EVERY_KIND,
    forMembers: { id: string }[] = [],
    over: Record<string, unknown> = {},
  ) => {
    const made = await actions.createTask(db, who(officer), {
      title: "Spring transcript",
      termId: term.id,
      dueOn: "2027-03-19",
      how: "form",
      approverMemberId: approver.id,
      audience: { memberIds: forMembers.map((m) => m.id) },
      ...over,
    });
    expect(made.ok, messages(made)).toBe(true);
    const taskId = made.data.id as string;
    if (questions.length) {
      const saved = await actions.saveForm(db, who(officer), {
        taskId,
        sections: [],
        questions,
      });
      expect(saved.ok, messages(saved)).toBe(true);
    }
    return taskId;
  };
  const form = async (taskId: string, as = officer) =>
    tasks.getTaskForm(db, await loadAccess(db, as.id), taskId);
  /** The saved questions by label, so a test can address answers by id. */
  const byLabel = async (taskId: string) => {
    const f = await form(taskId);
    return Object.fromEntries(
      f.questions.map((q: any) => [q.label, q.id as string]),
    ) as Record<string, string>;
  };
  const own = async (taskId: string, as: { id: string }) =>
    tasks.getOwnSubmission(db, await loadAccess(db, as.id), taskId);
  const submit = (taskId: string, as: { id: string }, answers: unknown) =>
    actions.submitForm(db, who(as), { taskId, answers });
  const rows = (taskId: string) =>
    db
      .select()
      .from(s.taskSubmissions)
      .where(eq(s.taskSubmissions.taskId, taskId)) as Promise<any[]>;
  const setState = (
    taskId: string,
    as: { id: string },
    state: string,
    extra: Record<string, unknown> = {},
  ) =>
    db
      .update(s.taskSubmissions)
      .set({ state, ...extra })
      .where(
        and(
          eq(s.taskSubmissions.taskId, taskId),
          eq(s.taskSubmissions.memberId, as.id),
        ),
      );

  return {
    ...t,
    s,
    term,
    actions,
    tasks,
    member,
    grantedOnly,
    officer,
    approver,
    who,
    formTask,
    form,
    byLabel,
    own,
    submit,
    rows,
    setState,
  };
}

/** Answers to EVERY_KIND, by question id. */
function fullAnswers(
  ids: Record<string, string>,
  over: Record<string, unknown> = {},
) {
  return {
    [ids["Full name"]]: "Alex Kim",
    [ids["Anything we should know"]]: "Allergic to cats.",
    [ids["Shirt size"]]: "M",
    [ids["Days you can come"]]: ["Mon", "Tue"],
    [ids["Home chapter"]]: "Alpha",
    [ids["Graduation date"]]: "2028-05-20",
    ...over,
  };
}

// ---- a task done by a form ---------------------------------------------------

describe("Making a task done by a form", () => {
  it("Confirm a task made with 'A form' is stored as a form task with its approver, and the members it is for see it", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([], [m]);
    const [row] = await w.db
      .select()
      .from(w.s.tasks)
      .where(eq(w.s.tasks.id, id));
    expect(row.how).toBe("form");
    expect(row.approverMemberId).toBe(w.approver.id);
    const todo = (
      await w.tasks.listOwnTasks(w.db, m.id, { termId: w.term.id })
    ).todo.map((t: any) => t.id);
    expect(todo).toEqual([id]);
  });

  it("Confirm the person who approves must hold 'Approve form answers', and a task with a stale pick is refused and saves nothing", async () => {
    const w = await world();
    const m = await w.member();
    const noPermission = await w.grantedOnly("create-tasks");
    const task = (approverMemberId: string) =>
      w.actions.createTask(w.db, w.who(w.officer), {
        title: "Spring transcript",
        termId: w.term.id,
        dueOn: "2027-03-19",
        how: "form",
        approverMemberId,
        audience: { memberIds: [m.id] },
      });
    // Someone who holds it is accepted.
    const fine = await task(w.approver.id);
    expect(fine.ok, messages(fine)).toBe(true);
    // Someone who doesn't is refused, and only the first task was saved.
    const r = await task(noPermission.id);
    expect(r.ok, messages(r)).toBe(false);
    expect(await w.db.select().from(w.s.tasks)).toHaveLength(1);
  });

  it("Confirm saving changes to a form task keeps it a form task with its approver and its questions", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME, SIZE], [m]);
    const before = await w.form(id);
    const r = await w.actions.updateTask(w.db, w.who(w.officer), {
      id,
      title: "Spring transcript, new title",
      termId: w.term.id,
      dueOn: "2027-03-26",
      how: "form",
      approverMemberId: w.approver.id,
      audience: { memberIds: [m.id] },
    });
    expect(r.ok, messages(r)).toBe(true);
    const [row] = await w.db
      .select()
      .from(w.s.tasks)
      .where(eq(w.s.tasks.id, id));
    expect(row.how).toBe("form");
    expect(row.approverMemberId).toBe(w.approver.id);
    expect(await w.form(id)).toEqual(before);
  });

  it("Confirm a form task can't be made while the form-builder switch is off, and a task people tick off still can", async () => {
    const w = await world();
    const m = await w.member();
    const base = {
      title: "Spring transcript",
      termId: w.term.id,
      dueOn: "2027-03-19",
      audience: { memberIds: [m.id] },
    };
    const asForm = () =>
      w.actions.createTask(w.db, w.who(w.officer), {
        ...base,
        how: "form",
        approverMemberId: w.approver.id,
      });
    // With the switch on, a form task is made.
    const on = await asForm();
    expect(on.ok, messages(on)).toBe(true);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "form-builder"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    // With it off, it isn't, and a task people tick off still is.
    const off = await asForm();
    expect(off.ok, messages(off)).toBe(false);
    expect(await w.db.select().from(w.s.tasks)).toHaveLength(1);
    const tick = await w.actions.createTask(w.db, w.who(w.officer), base);
    expect(tick.ok, messages(tick)).toBe(true);
    expect(await w.db.select().from(w.s.tasks)).toHaveLength(2);
  });
});

// ---- building the form -------------------------------------------------------

describe("Building the form", () => {
  it("Confirm an officer saves a form with a short answer, paragraph, multiple choice, checkboxes, dropdown and date question, some required, and it reads back in that order", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask(EVERY_KIND, [m]);
    const f = await w.form(id);
    expect(f.questions).toEqual(
      EVERY_KIND.map((q) =>
        expect.objectContaining({
          id: expect.any(String),
          kind: q.kind,
          label: q.label,
          required: q.required ?? false,
        }),
      ),
    );
    const optionsOf = (label: string) =>
      f.questions
        .find((q: any) => q.label === label)
        .options.map((o: any) => o.label);
    expect(optionsOf("Shirt size")).toEqual(["S", "M", "L"]);
    expect(optionsOf("Days you can come")).toEqual(["Mon", "Tue"]);
    expect(optionsOf("Home chapter")).toEqual(["Alpha", "Beta"]);
    // A member the task is for reads the same form.
    expect((await w.form(id, m)).questions).toEqual(f.questions);
  });

  it("Confirm saving the form again replaces it: the new order, a removed question gone, and a question that keeps its id keeps it", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME, NOTES, SIZE], [m]);
    const ids = await w.byLabel(id);
    const saved = await w.actions.saveForm(w.db, w.who(w.officer), {
      taskId: id,
      sections: [],
      questions: [
        { ...SIZE, id: ids["Shirt size"] },
        { ...NAME, id: ids["Full name"], label: "Legal name" },
        GRAD,
      ],
    });
    expect(saved.ok, messages(saved)).toBe(true);
    const f = await w.form(id);
    expect(f.questions.map((q: any) => q.label)).toEqual([
      "Shirt size",
      "Legal name",
      "Graduation date",
    ]);
    expect(f.questions[0].id).toBe(ids["Shirt size"]);
    expect(f.questions[1].id).toBe(ids["Full name"]);
    const stored = await w.db
      .select()
      .from(w.s.taskQuestions)
      .where(eq(w.s.taskQuestions.taskId, id));
    expect(stored).toHaveLength(3);
  });

  it("Confirm a question without a title, or a choice question without options, is refused with the form's messages and nothing is saved", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([], [m]);
    const noTitle = await w.actions.saveForm(w.db, w.who(w.officer), {
      taskId: id,
      sections: [],
      questions: [NAME, { kind: "short", label: "   " }],
    });
    expect(noTitle.ok).toBe(false);
    expect(noTitle.error).toBe("invalid-input");
    expect(messages(noTitle)).toContain("Give question 2 a title.");
    for (const kind of ["choice", "checkboxes", "dropdown"]) {
      const noOptions = await w.actions.saveForm(w.db, w.who(w.officer), {
        taskId: id,
        sections: [],
        questions: [NAME, NOTES, { kind, label: "Pick one", options: [] }],
      });
      expect(noOptions.ok, kind).toBe(false);
      expect(noOptions.error, kind).toBe("invalid-input");
      expect(messages(noOptions), kind).toContain(
        "Add at least one option to question 3.",
      );
    }
    expect(await w.db.select().from(w.s.taskQuestions)).toEqual([]);
  });

  it("Confirm only someone with 'Create tasks' saves a form, and a task that doesn't exist is not found", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME], [m]);
    const before = await w.form(id);
    const send = (actor: { memberId: string } | null, taskId = id) =>
      w.actions.saveForm(w.db, actor, {
        taskId,
        sections: [],
        questions: [{ kind: "short", label: "Sneaky" }],
      });
    expect(await send(w.who(m))).toEqual({ ok: false, error: "forbidden" });
    expect(await send(w.who(w.approver))).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect((await send(null)).error).toBe("not-signed-in");
    expect(
      await send(w.who(w.officer), "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11"),
    ).toEqual({ ok: false, error: "not-found" });
    expect(await w.form(id)).toEqual(before);
  });
});

// ---- filling it in ------------------------------------------------------------

describe("Filling in the form", () => {
  it("Confirm a member the task is for submits answers to every kind of question and they are kept as their submission", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask(EVERY_KIND, [m]);
    const ids = await w.byLabel(id);
    const answers = fullAnswers(ids);
    const r = await w.submit(id, m, answers);
    expect(r.ok, messages(r)).toBe(true);
    const mine = await w.own(id, m);
    expect(mine.state).toBe("submitted");
    expect(mine.answers).toEqual(answers);
    expect(mine.submittedAt).toBeInstanceOf(Date);
  });

  it("Confirm a required question left empty stops the submission and says which, and an optional one may stay empty", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask(EVERY_KIND, [m]);
    const ids = await w.byLabel(id);
    const required = [ids["Full name"], ids["Shirt size"]];
    const optional = [
      ids["Anything we should know"],
      ids["Days you can come"],
      ids["Home chapter"],
      ids["Graduation date"],
    ];

    // Left out altogether: both required questions are named, no other.
    const none = await w.submit(id, m, {});
    expect(none.ok).toBe(false);
    expect(none.error).toBe("invalid-input");
    for (const q of required) {
      expect(none.fieldErrors[q], q).toEqual(["Answer this question."]);
    }
    for (const q of optional) expect(none.fieldErrors[q], q).toBeUndefined();

    // Empty text, and text of only spaces, count as empty.
    for (const empty of ["", "   "]) {
      const r = await w.submit(id, m, {
        [ids["Full name"]]: empty,
        [ids["Shirt size"]]: "M",
      });
      expect(r.ok, JSON.stringify(empty)).toBe(false);
      expect(r.fieldErrors[ids["Full name"]]).toEqual([
        "Answer this question.",
      ]);
      expect(r.fieldErrors[ids["Shirt size"]]).toBeUndefined();
    }
    expect(await w.rows(id)).toEqual([]);

    // Only the required ones answered is enough.
    const ok = await w.submit(id, m, {
      [ids["Full name"]]: "Alex Kim",
      [ids["Shirt size"]]: "M",
    });
    expect(ok.ok, messages(ok)).toBe(true);
  });

  it("Confirm a required checkboxes question with no box ticked counts as empty", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([{ ...DAYS, required: true }, NAME], [m]);
    const ids = await w.byLabel(id);
    const none = await w.submit(id, m, {
      [ids["Days you can come"]]: [],
      [ids["Full name"]]: "Alex Kim",
    });
    expect(none.ok).toBe(false);
    expect(none.fieldErrors[ids["Days you can come"]]).toEqual([
      "Answer this question.",
    ]);
    expect(await w.rows(id)).toEqual([]);
    const some = await w.submit(id, m, {
      [ids["Days you can come"]]: ["Tue"],
      [ids["Full name"]]: "Alex Kim",
    });
    expect(some.ok, messages(some)).toBe(true);
  });

  it("Confirm a member the task isn't for, or no one signed in, can't submit it, and nothing is saved", async () => {
    const w = await world();
    const m = await w.member();
    const stranger = await w.member();
    const id = await w.formTask([NAME], [m]);
    const ids = await w.byLabel(id);
    const answers = { [ids["Full name"]]: "Alex Kim" };
    expect(await w.submit(id, stranger, answers)).toEqual({
      ok: false,
      error: "forbidden",
    });
    const signedOut = await w.actions.submitForm(w.db, null, {
      taskId: id,
      answers,
    });
    expect(signedOut.error).toBe("not-signed-in");
    expect(
      await w.submit("5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11", m, answers),
    ).toEqual({ ok: false, error: "not-found" });
    expect(await w.rows(id)).toEqual([]);
  });
});

// ---- one submission per member --------------------------------------------------

describe("One submission per member", () => {
  it("Confirm submitting again updates the member's one submission to the latest answers instead of adding another", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask(EVERY_KIND, [m]);
    const ids = await w.byLabel(id);
    await w.submit(id, m, fullAnswers(ids));
    const second = fullAnswers(ids, {
      [ids["Full name"]]: "Alexander Kim",
      [ids["Shirt size"]]: "L",
      [ids["Days you can come"]]: ["Tue"],
    });
    const r = await w.submit(id, m, second);
    expect(r.ok, messages(r)).toBe(true);
    expect(await w.rows(id)).toHaveLength(1);
    const mine = await w.own(id, m);
    expect(mine.answers).toEqual(second);
    expect(mine.state).toBe("submitted");
  });

  it("Confirm two sends at the same moment still leave one submission, holding the answers of one of them", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME], [m]);
    const ids = await w.byLabel(id);
    const a = { [ids["Full name"]]: "Alex" };
    const b = { [ids["Full name"]]: "Alexander" };
    const results = await Promise.all([w.submit(id, m, a), w.submit(id, m, b)]);
    for (const r of results) expect(r.ok, messages(r)).toBe(true);
    const stored = await w.rows(id);
    expect(stored).toHaveLength(1);
    expect([a, b]).toContainEqual(stored[0].answers);
  });

  it("Confirm each member has a submission of their own, and one member sending again leaves the others' alone", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();
    const id = await w.formTask([NAME], [a, b]);
    const ids = await w.byLabel(id);
    await w.submit(id, a, { [ids["Full name"]]: "Ann" });
    await w.submit(id, b, { [ids["Full name"]]: "Bea" });
    await w.submit(id, a, { [ids["Full name"]]: "Anna" });
    expect(await w.rows(id)).toHaveLength(2);
    expect((await w.own(id, a)).answers).toEqual({
      [ids["Full name"]]: "Anna",
    });
    expect((await w.own(id, b)).answers).toEqual({ [ids["Full name"]]: "Bea" });
  });

  it("Confirm a member who hasn't sent anything has no submission", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME], [m]);
    expect(await w.own(id, m)).toBeNull();
  });
});

// ---- editing until approved or closed -----------------------------------------------

describe("Editing a submission", () => {
  it("Confirm a member can edit their answers while they are waiting for approval, and the latest are kept", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME, SIZE], [m]);
    const ids = await w.byLabel(id);
    await w.submit(id, m, {
      [ids["Full name"]]: "Alex Kim",
      [ids["Shirt size"]]: "M",
    });
    const r = await w.submit(id, m, {
      [ids["Full name"]]: "Alex Kim",
      [ids["Shirt size"]]: "L",
    });
    expect(r.ok, messages(r)).toBe(true);
    expect((await w.own(id, m)).answers[ids["Shirt size"]]).toBe("L");
  });

  it("Confirm a member whose answers were sent back can edit and send again, and the submission is waiting for approval once more", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME], [m]);
    const ids = await w.byLabel(id);
    await w.submit(id, m, { [ids["Full name"]]: "Alex Kim" });
    await w.setState(id, m, "sent-back", {
      decidedByMemberId: w.approver.id,
      decidedAt: new Date(),
      note: "The transcript is from last term.",
    });
    const r = await w.submit(id, m, { [ids["Full name"]]: "Alexander Kim" });
    expect(r.ok, messages(r)).toBe(true);
    const mine = await w.own(id, m);
    expect(mine.state).toBe("submitted");
    expect(mine.answers).toEqual({ [ids["Full name"]]: "Alexander Kim" });
    expect(await w.rows(id)).toHaveLength(1);
  });

  it("Confirm after approval a member can't edit, the action refuses, and the approved answers stay as they were", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME], [m]);
    const ids = await w.byLabel(id);
    const approved = { [ids["Full name"]]: "Alex Kim" };
    await w.submit(id, m, approved);
    await w.setState(id, m, "approved", {
      decidedByMemberId: w.approver.id,
      decidedAt: new Date(),
    });
    const r = await w.submit(id, m, { [ids["Full name"]]: "Someone Else" });
    expect(r.ok, messages(r)).toBe(false);
    const mine = await w.own(id, m);
    expect(mine.state).toBe("approved");
    expect(mine.answers).toEqual(approved);
    expect(await w.rows(id)).toHaveLength(1);
  });

  it("Confirm after the task closes a member can't edit, the action says it closed, and the answers stay as they were", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME], [m]);
    const ids = await w.byLabel(id);
    const kept = { [ids["Full name"]]: "Alex Kim" };
    await w.submit(id, m, kept);
    // The task is due Mar 19 and its term ends May 14, so it closes on May 14.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-05-16T20:00:00Z"),
    );
    const r = await w.submit(id, m, { [ids["Full name"]]: "Late edit" });
    expect(r).toEqual({ ok: false, error: "closed" });
    expect((await w.own(id, m)).answers).toEqual(kept);
  });

  it("Confirm after the task closes a member who hadn't sent anything can't send, and no submission is made", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME], [m]);
    const ids = await w.byLabel(id);
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-05-16T20:00:00Z"),
    );
    const r = await w.submit(id, m, { [ids["Full name"]]: "Too late" });
    expect(r).toEqual({ ok: false, error: "closed" });
    expect(await w.rows(id)).toEqual([]);
  });

  it("Confirm the same task still takes answers on its last open day", async () => {
    const w = await world("2027-05-14T20:00:00Z");
    const m = await w.member();
    const id = await w.formTask([NAME], [m], { dueOn: "2027-03-19" });
    const ids = await w.byLabel(id);
    const r = await w.submit(id, m, { [ids["Full name"]]: "On time" });
    expect(r.ok, messages(r)).toBe(true);
  });
});

// ---- telling the approver ----------------------------------------------------------

describe("Telling the approver", () => {
  it("Confirm a submission tells the person named to approve it, and not someone else who could approve", async () => {
    const w = await world();
    const m = await w.member();
    const alsoCan = await w.grantedOnly("approve-form-answers");
    const id = await w.formTask([NAME], [m]);
    const ids = await w.byLabel(id);
    // Only this kind counts: other features send their own notices to the
    // same people (a new task reaches the member it is for).
    const told = (member: { id: string }) =>
      w.db
        .select()
        .from(w.s.notifications)
        .where(
          and(
            eq(w.s.notifications.memberId, member.id),
            eq(w.s.notifications.kind, "form-to-approve"),
          ),
        ) as Promise<any[]>;
    expect(await told(w.approver)).toEqual([]);
    const r = await w.submit(id, m, { [ids["Full name"]]: "Alex Kim" });
    expect(r.ok, messages(r)).toBe(true);
    const got = await told(w.approver);
    expect(got.map((n) => n.kind)).toEqual(["form-to-approve"]);
    expect(await told(alsoCan)).toEqual([]);
    expect(await told(w.officer)).toEqual([]);
    expect(await told(m)).toEqual([]);
  });
});

// ---- a form that already has answers ---------------------------------------------------

describe("Changing a form that already has answers", () => {
  it("Confirm an officer can save changes to a form members have answered, and the answers to the questions that stay are kept", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();
    const id = await w.formTask([NAME, SIZE, GRAD], [a, b]);
    const ids = await w.byLabel(id);
    await w.submit(id, a, {
      [ids["Full name"]]: "Ann Lee",
      [ids["Shirt size"]]: "M",
      [ids["Graduation date"]]: "2028-05-20",
    });
    await w.submit(id, b, {
      [ids["Full name"]]: "Bea Fox",
      [ids["Shirt size"]]: "S",
    });

    const saved = await w.actions.saveForm(w.db, w.who(w.officer), {
      taskId: id,
      sections: [],
      removesAnswers: [ids["Graduation date"]],
      questions: [
        {
          ...SIZE,
          id: ids["Shirt size"],
          label: "T-shirt size",
          options: [
            { label: "S" },
            { label: "M" },
            { label: "L" },
            { label: "XL" },
          ],
        },
        { ...NAME, id: ids["Full name"] },
        { kind: "short", label: "Phone number" },
      ],
    });
    expect(saved.ok, messages(saved)).toBe(true);

    const f = await w.form(id);
    expect(f.questions.map((q: any) => q.label)).toEqual([
      "T-shirt size",
      "Full name",
      "Phone number",
    ]);
    expect(await w.rows(id)).toHaveLength(2);
    const mineA = await w.own(id, a);
    expect(mineA.state).toBe("submitted");
    expect(mineA.answers[ids["Full name"]]).toBe("Ann Lee");
    expect(mineA.answers[ids["Shirt size"]]).toBe("M");
    expect((await w.own(id, b)).answers[ids["Full name"]]).toBe("Bea Fox");
    // The removed question's answer goes with it.
    expect(Object.keys(mineA.answers)).not.toContain(ids["Graduation date"]);
  });

  it("Confirm turning an answered question into one with a different kind of answer drops its answers from every submission, and the other answers stay", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();
    const id = await w.formTask([NAME, NOTES, DAYS], [a, b]);
    const ids = await w.byLabel(id);
    const name = ids["Full name"];
    const notes = ids["Anything we should know"];
    const days = ids["Days you can come"];
    await w.submit(id, a, {
      [name]: "Sam",
      [notes]: "Allergic to cats.",
      [days]: ["Mon", "Tue"],
    });
    await w.submit(id, b, {
      [name]: "Bea Fox",
      [notes]: "Likes dogs.",
      [days]: ["Tue"],
    });

    // Short answer -> date (text -> a day) loses its answers; paragraph -> short
    // answer (text -> text) keeps them.
    const saved = await w.actions.saveForm(w.db, w.who(w.officer), {
      taskId: id,
      sections: [],
      removesAnswers: [name],
      questions: [
        { ...GRAD, id: name },
        { ...NOTES, kind: "short", id: notes },
        { ...DAYS, id: days },
      ],
    });
    expect(saved.ok, messages(saved)).toBe(true);

    const f = await w.form(id);
    expect(f.questions.map((q: any) => [q.id, q.kind])).toEqual([
      [name, "date"],
      [notes, "short"],
      [days, "checkboxes"],
    ]);
    expect(await w.rows(id)).toHaveLength(2);
    const mineA = await w.own(id, a);
    expect(mineA, "the submission is still there").not.toBeNull();
    expect(mineA.state).toBe("submitted");
    expect(Object.keys(mineA.answers)).not.toContain(name);
    expect(mineA.answers).toEqual({
      [notes]: "Allergic to cats.",
      [days]: ["Mon", "Tue"],
    });
    expect((await w.own(id, b)).answers).toEqual({
      [notes]: "Likes dogs.",
      [days]: ["Tue"],
    });
  });

  it("Confirm turning an answered question into another kind with the same kind of answer keeps its answers", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME, SIZE], [m]);
    const ids = await w.byLabel(id);
    const answers = {
      [ids["Full name"]]: "Alex Kim",
      [ids["Shirt size"]]: "M",
    };
    await w.submit(id, m, answers);

    const saved = await w.actions.saveForm(w.db, w.who(w.officer), {
      taskId: id,
      sections: [],
      questions: [
        { ...NAME, kind: "paragraph", id: ids["Full name"] },
        { ...SIZE, kind: "dropdown", id: ids["Shirt size"] },
      ],
    });
    expect(saved.ok, messages(saved)).toBe(true);

    expect((await w.own(id, m)).answers).toEqual(answers);
  });

  it("Confirm a member can still send their answers to the changed form, including a question added since", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME], [m]);
    const ids = await w.byLabel(id);
    await w.submit(id, m, { [ids["Full name"]]: "Alex Kim" });
    await w.actions.saveForm(w.db, w.who(w.officer), {
      taskId: id,
      sections: [],
      questions: [
        { ...NAME, id: ids["Full name"] },
        { kind: "short", label: "Phone number", required: true },
      ],
    });
    const phone = (await w.byLabel(id))["Phone number"];
    const without = await w.submit(id, m, { [ids["Full name"]]: "Alex Kim" });
    expect(without.ok).toBe(false);
    expect(without.fieldErrors[phone]).toEqual(["Answer this question."]);
    const r = await w.submit(id, m, {
      [ids["Full name"]]: "Alex Kim",
      [phone]: "555-0100",
    });
    expect(r.ok, messages(r)).toBe(true);
    expect((await w.own(id, m)).answers[phone]).toBe("555-0100");
  });

  it("Confirm approved answers to a question that stays are kept when the form changes", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME, GRAD], [m]);
    const ids = await w.byLabel(id);
    await w.submit(id, m, { [ids["Full name"]]: "Alex Kim" });
    await w.setState(id, m, "approved", {
      decidedByMemberId: w.approver.id,
      decidedAt: new Date(),
    });
    const saved = await w.actions.saveForm(w.db, w.who(w.officer), {
      taskId: id,
      sections: [],
      questions: [{ ...NAME, id: ids["Full name"], label: "Legal name" }],
    });
    expect(saved.ok, messages(saved)).toBe(true);
    const mine = await w.own(id, m);
    expect(mine.state).toBe("approved");
    expect(mine.answers).toEqual({ [ids["Full name"]]: "Alex Kim" });
  });
});

// ---- changes that would remove answers ------------------------------------------------

/**
 * A form answered by two members: Ann's answers are approved, Bea's sent back.
 * Both gave a name and a size; only Ann gave a graduation date; nobody wrote notes.
 */
async function answered() {
  const w = await world();
  const a = await w.member();
  const b = await w.member();
  const id = await w.formTask([NAME, SIZE, GRAD, NOTES], [a, b]);
  const ids = await w.byLabel(id);
  const name = ids["Full name"];
  const size = ids["Shirt size"];
  const grad = ids["Graduation date"];
  const notes = ids["Anything we should know"];
  await w.submit(id, a, {
    [name]: "Ann Lee",
    [size]: "M",
    [grad]: "2028-05-20",
  });
  await w.submit(id, b, { [name]: "Bea Fox", [size]: "S" });
  await w.setState(id, a, "approved", {
    decidedByMemberId: w.approver.id,
    decidedAt: new Date(),
  });
  await w.setState(id, b, "sent-back", {
    note: "Sign page 2.",
    decidedByMemberId: w.approver.id,
    decidedAt: new Date(),
  });

  const keep = {
    name: { ...NAME, id: name },
    size: { ...SIZE, id: size },
    grad: { ...GRAD, id: grad },
    notes: { ...NOTES, id: notes },
  };
  const change = (
    questions: unknown[],
    over: Record<string, unknown> = {},
  ) => ({
    taskId: id,
    sections: [],
    questions,
    ...over,
  });
  const describeChange = (questions: unknown[], as = w.officer) =>
    w.actions.describeFormChange(w.db, w.who(as), change(questions));
  const save = (questions: unknown[], over: Record<string, unknown> = {}) =>
    w.actions.saveForm(w.db, w.who(w.officer), change(questions, over));
  /** Everything a refused save must leave as it was. */
  const stored = async () => ({
    form: await w.form(id),
    task: await w.db.select().from(w.s.tasks),
    sections: await w.db.select().from(w.s.taskFormSections),
    answers: new Map(
      (await w.rows(id)).map((r) => [r.memberId, [r.state, r.answers]]),
    ),
    audits: (await w.db.select().from(w.s.auditLog)).length,
  });

  return {
    w,
    a,
    b,
    id,
    name,
    size,
    grad,
    notes,
    keep,
    change,
    describeChange,
    save,
    stored,
  };
}

describe("A change that would remove answers", () => {
  it("Confirm describing a change lists each question that would lose answers, in the order the form has now, under its saved title with how many members' answers go, approved and sent back alike, and changes nothing", async () => {
    const f = await answered();
    const before = await f.stored();

    // Size goes, the name becomes a date, and the notes nobody wrote go too.
    const r = await f.describeChange([
      { ...GRAD, id: f.grad },
      { ...GRAD, id: f.name, label: "When you joined" },
    ]);

    expect(r.ok, messages(r)).toBe(true);
    expect(r.data).toEqual({
      removed: [
        {
          id: f.name,
          label: "Full name",
          change: "type",
          answers: 2,
          files: 0,
        },
        {
          id: f.size,
          label: "Shirt size",
          change: "removed",
          answers: 2,
          files: 0,
        },
      ],
    });
    expect(await f.stored()).toEqual(before);
  });

  it("Confirm a new title, a new order, a change to a kind that takes the same answers, a new question and removing a question nobody answered lose nothing, and save without saying so", async () => {
    const f = await answered();
    const harmless = [
      { ...f.keep.grad },
      { ...f.keep.size, kind: "dropdown", label: "T-shirt size" },
      { ...f.keep.name, kind: "paragraph" },
      { kind: "short", label: "Phone number" },
    ];
    const answers = (await f.stored()).answers;

    const r = await f.describeChange(harmless);
    expect(r.ok, messages(r)).toBe(true);
    expect(r.data).toEqual({ removed: [] });

    const saved = await f.save(harmless);
    expect(saved.ok, messages(saved)).toBe(true);
    expect((await f.stored()).answers).toEqual(answers);
  });

  it("Confirm a form nobody has answered loses nothing, whatever is removed", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME, GRAD], [m]);
    const input = { taskId: id, sections: [], questions: [SIZE] };

    const r = await w.actions.describeFormChange(w.db, w.who(w.officer), input);
    expect(r.ok, messages(r)).toBe(true);
    expect(r.data).toEqual({ removed: [] });
    const saved = await w.actions.saveForm(w.db, w.who(w.officer), input);
    expect(saved.ok, messages(saved)).toBe(true);
  });

  const losses = [
    ["removing an answered question", "removed"],
    ["changing an answered question's kind", "reshaped"],
  ] as const;

  it.each(losses)(
    "Confirm saving a form %s without saying answers go is refused, and no question, section, setting, answer or audit entry changes",
    async (_case, how) => {
      const f = await answered();
      const before = await f.stored();
      const [first, second] = [randomUUID(), randomUUID()];
      const placed = (q: object, sectionId: string) => ({ ...q, sectionId });
      // The rest of the save would change all sorts, and none of it may.
      const questions = [
        placed({ ...f.keep.name, label: "Legal name" }, first),
        placed(f.keep.size, first),
        ...(how === "removed" ? [] : [placed({ ...NAME, id: f.grad }, second)]),
        placed(f.keep.notes, second),
        placed({ kind: "short", label: "Phone number" }, second),
      ];

      const r = await f.save(questions, {
        sections: [
          { id: first, title: "About you", nextSectionId: second },
          { id: second, title: "The rest", nextSectionId: null },
        ],
        deleteUploads: "when-task-closes",
      });

      expect(r.ok, messages(r)).toBe(false);
      expect(r.error).toBe("invalid-input");
      expect(Object.keys(r.fieldErrors)).toEqual(["removesAnswers"]);
      expect(await f.stored()).toEqual(before);
    },
  );

  it("Confirm saving with removesAnswers removes the question and its answers, and keeps the others", async () => {
    const f = await answered();

    const r = await f.save([f.keep.name, f.keep.size, f.keep.notes], {
      removesAnswers: [f.grad],
    });

    expect(r.ok, messages(r)).toBe(true);
    expect((await f.w.form(f.id)).questions.map((q: any) => q.id)).toEqual([
      f.name,
      f.size,
      f.notes,
    ]);
    expect((await f.w.own(f.id, f.a)).answers).toEqual({
      [f.name]: "Ann Lee",
      [f.size]: "M",
    });
    expect((await f.w.own(f.id, f.a)).state).toBe("approved");
  });

  it("Confirm an answer sent between describing a change and saving it still stops the save", async () => {
    const f = await answered();
    const without = [f.keep.name, f.keep.size, f.keep.grad];
    const described = await f.describeChange(without);
    expect(described.ok, messages(described)).toBe(true);
    expect(described.data).toEqual({ removed: [] });

    const sent = await f.w.submit(f.id, f.b, {
      [f.name]: "Bea Fox",
      [f.size]: "S",
      [f.notes]: "Likes dogs.",
    });
    expect(sent.ok, messages(sent)).toBe(true);
    const r = await f.save(without);

    expect(r.ok, messages(r)).toBe(false);
    expect(Object.keys(r.fieldErrors)).toEqual(["removesAnswers"]);
    expect((await f.w.own(f.id, f.b)).answers[f.notes]).toBe("Likes dogs.");
  });

  it("Confirm a save goes ahead only for the questions the officer was asked about: one answered since and not listed stops it", async () => {
    const f = await answered();
    // Both go: the graduation date, answered, and the notes nobody has written yet.
    const without = [f.keep.name, f.keep.size];
    const described = await f.describeChange(without);
    expect(described.data.removed.map((q: any) => q.id)).toEqual([f.grad]);

    const sent = await f.w.submit(f.id, f.b, {
      [f.name]: "Bea Fox",
      [f.size]: "S",
      [f.notes]: "Likes dogs.",
    });
    expect(sent.ok, messages(sent)).toBe(true);
    const before = await f.stored();

    const r = await f.save(without, { removesAnswers: [f.grad] });

    expect(r.ok, messages(r)).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(Object.keys(r.fieldErrors)).toEqual(["removesAnswers"]);
    expect(await f.stored()).toEqual(before);

    const again = await f.save(without, {
      removesAnswers: [f.grad, f.notes],
    });
    expect(again.ok, messages(again)).toBe(true);
    expect((await f.w.form(f.id)).questions.map((q: any) => q.id)).toEqual([
      f.name,
      f.size,
    ]);
    expect((await f.w.own(f.id, f.b)).answers).toEqual({
      [f.name]: "Bea Fox",
      [f.size]: "S",
    });
  });

  it("Confirm describing a change needs what saving the form needs: signing in, permission to create tasks and the form-builder switch", async () => {
    const f = await answered();
    const input = f.change([f.keep.name]);

    expect(
      await f.w.actions.describeFormChange(f.w.db, null, input),
    ).toMatchObject({ ok: false, error: "not-signed-in" });
    expect(await f.describeChange([f.keep.name], f.a)).toMatchObject({
      ok: false,
      error: "forbidden",
    });

    await f.w.db
      .update(f.w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(f.w.s.featureSwitches.name, "form-builder"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(await f.describeChange([f.keep.name])).toMatchObject({
      ok: false,
      error: "not-found",
    });
  });
});

// ---- answers sent while the form is being changed -------------------------------------

// PGlite runs one transaction at a time, so two calls made at once take turns: this can't show
// them overlapping. Each is started first in one of the cases, and what must hold either way is
// that no answer is stored against a question that's gone or that no longer takes its shape.

describe("Answers sent while the form is being changed", () => {
  const cases = ["a first send", "sending again"].flatMap((send) =>
    ["removes its question", "changes its question's kind"].flatMap((change) =>
      ["the officer", "the member"].map((first) => [send, change, first]),
    ),
  );

  it.each(cases)(
    "Confirm %s made as the officer %s, %s starting first, stores nothing the form no longer takes",
    async (send, change, first) => {
      const w = await world();
      const m = await w.member();
      const id = await w.formTask([NAME, NOTES], [m]);
      const ids = await w.byLabel(id);
      const name = ids["Full name"];
      const notes = ids["Anything we should know"];
      const answers = { [name]: "Alex Kim", [notes]: "Likes dogs." };
      const again = send === "sending again";
      if (again) expect((await w.submit(id, m, answers)).ok).toBe(true);
      const removes = change === "removes its question";

      const save = () =>
        w.actions.saveForm(w.db, w.who(w.officer), {
          taskId: id,
          sections: [],
          // An officer who was told of the answers already there goes ahead.
          removesAnswers: again ? [notes] : [],
          questions: removes
            ? [{ ...NAME, id: name }]
            : [
                { ...NAME, id: name },
                { ...GRAD, id: notes },
              ],
        });
      const submit = () => w.submit(id, m, answers);
      const officerFirst = first === "the officer";
      const [one, two] = await Promise.all(
        officerFirst ? [save(), submit()] : [submit(), save()],
      );
      const [saved, sent] = officerFirst ? [one, two] : [two, one];

      const questions = (await w.form(id)).questions;
      for (const row of await w.rows(id)) {
        for (const [key, value] of Object.entries(row.answers)) {
          const q = questions.find((x: any) => x.id === key);
          expect(q, `an answer is kept under a removed question`).toBeDefined();
          if (q.kind === "date") expect(value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
      }
      // Without saying answers go, the officer is refused once one is there.
      if (!saved.ok) {
        expect(Object.keys(saved.fieldErrors)).toEqual(["removesAnswers"]);
        expect(sent.ok, messages(sent)).toBe(true);
      }
    },
  );
});

// ---- the switch ----------------------------------------------------------------------

describe("The form-builder switch", () => {
  it("Confirm the form-builder switch covers the form and answer pages but not the task pages around them", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    const id = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";
    expect(featureForPath(`/tasks/${id}/form`)).toBe("form-builder");
    expect(featureForPath(`/tasks/${id}/answer`)).toBe("form-builder");
    for (const path of [
      "/tasks/new",
      `/tasks/${id}`,
      `/tasks/${id}/edit`,
      `/tasks/${id}/members`,
    ]) {
      expect(featureForPath(path), path).toBe("tasks");
    }
    expect(featureForPath("/tasks")).not.toBe("form-builder");
  });

  it("Confirm saving or sending a form answers not found while the form-builder switch is off, even for an admin, and nothing changes", async () => {
    const w = await world();
    const m = await w.member();
    const id = await w.formTask([NAME], [m]);
    const ids = await w.byLabel(id);
    const kept = { [ids["Full name"]]: "Alex Kim" };
    await w.submit(id, m, kept);
    const before = await w.form(id);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "form-builder"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });

    const saves = [w.officer, admin].map((who) =>
      w.actions.saveForm(w.db, w.who(who), {
        taskId: id,
        sections: [],
        questions: [{ kind: "short", label: "Sneaky" }],
      }),
    );
    for (const r of await Promise.all(saves)) expect(r.error).toBe("not-found");
    const send = await w.submit(id, m, { [ids["Full name"]]: "Changed" });
    expect(send.error).toBe("not-found");

    // Back on, nothing was touched while it was off.
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "everyone" })
      .where(eq(w.s.featureSwitches.name, "form-builder"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(await w.form(id)).toEqual(before);
    expect((await w.own(id, m)).answers).toEqual(kept);
  });
});
