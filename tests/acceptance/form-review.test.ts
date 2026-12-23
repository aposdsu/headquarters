// Acceptance tests for reviewing a form's submissions, server side. Vitest + PGlite, with the clock
// pinned. The screens are in form-review.spec.ts; with every switch off, the submission page is in
// form-review.switches-off.spec.ts. Building and filling in forms is in task-forms.test.ts.
//
// The interface these tests build to (written before any code). The actions are behind the
// "form-builder" switch and answer not-found while it's off.
//   server/actions/tasks.ts
//     approveSubmission(db, actor, { taskId, memberId, submittedAt? })
//     sendBackSubmission(db, actor, { taskId, memberId, note, submittedAt? })
//     reopenSubmission(db, actor, { taskId, memberId })
//         permission "approve-form-answers", else "forbidden"; no such submission is "not-found".
//         Approving: state "approved", decidedByMemberId and decidedAt set, one task_completions row,
//         the member told (kind "form-approved"). Sending back: state "sent-back", the note kept, the
//         same decided columns, the member told (kind "form-sent-back") with the note. An empty note is
//         "invalid-input" on `note`. Only a waiting submission can be approved or sent back, anything
//         else is "closed" and changes nothing. submittedAt (ISO string, when the reviewer's page read
//         it): when given and the member has sent new answers since, "closed".
//         Reopening: only an approved submission ("closed" otherwise), "closed" once the task's term has
//         ended; state back to "submitted", decided columns cleared, the completion deleted.
//     downloadSubmissions(db, actor, { taskId, filter? }) -> data { fileName, csv }
//         filter as for downloadWhosDone. Needs "approve-form-answers", and also "download-csvs" or
//         being the task's named approver, else "forbidden". One row for each member the table shows:
//         Member, Status, and a column per question. Formulas are neutralised as server/csv.ts does.
//     markTaskDone / markTaskNotDone answer "forbidden" for a task done by a form.
//     viewManagedTasks also works with "approve-form-answers" alone (the term's form tasks, whoever
//         made them); with "create-tasks" too it gives their own tasks, the term's dues task while
//         dues are on, and every form task.
//   server/tasks.ts
//     listSubmissions(db, access, taskId) -> [{ memberId, name, state, submittedAt, decidedBy, decidedAt,
//         answers }] | null (null without "approve-form-answers")
//     getSubmission(db, access, taskId, memberId) -> one of them | null
//     listOwnTasks(...) gives each task `answers`: { state: "submitted" | "sent-back", at: Date } |
//         null (not a form, or nothing sent), `at` being when it was sent or sent back. While answers
//         wait, the task is "open", never "due-soon" or "overdue", and comes last in To do; once it
//         closes it's "closed".
//   server/actions/tasks.ts
//     describeAudienceChange also takes the new `how` and gives `ticks`: how many members' ticks
//         saving would remove.
//     Reopening tells the member (kind "form-reopened", with the other decisions' setting), unless
//         they reopened their own.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { and, eq } from "drizzle-orm";
import Papa from "papaparse";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acceptInvitation } from "./accept-invitation.ts";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> };
type Id = { id: string };

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  (await load("@root/server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

// Noon on a Wednesday in the chapter's Pacific time.
const PINNED = "2027-02-10T20:00:00Z";
const SENT = "2027-02-08T18:00:00Z";
const LATER = "2027-02-11T20:00:00Z";
const NOWHERE = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";
const NOTE = "Sign page 2 too.";
const messages = (r: unknown) => JSON.stringify(r);
const iso = (value: unknown) => new Date(value as string).toISOString();

async function world() {
  const clock = await load("@root/server/clock.ts");
  const at = (when: string) => clock.pinClock(new Date(when));
  at(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as Id;

  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  for (const name of ["requirements", "tasks", "form-builder"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  const clearSwitches = async () =>
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  await clearSwitches();

  let n = 0;
  const person = (first: string, last: string) => {
    n += 1;
    return insert(s.members, {
      firstName: first,
      lastName: last,
      email: `person${n}@example.test`,
    }).then((m: any) => acceptInvitation(db, m));
  };
  const grantedOnly = async (
    first: string,
    last: string,
    ...permissions: string[]
  ) => {
    const m = await person(first, last);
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

  const actions = await load("@root/server/actions/tasks.ts");
  const tasks = await load("@root/server/tasks.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");
  const who = (m: Id) => ({ memberId: m.id });

  const maker = await grantedOnly("Olive", "Officer", "create-tasks");
  /** The task's named approver, without "Download CSVs". */
  const approver = await grantedOnly("Priya", "Raman", "approve-form-answers");
  /** Holds "Approve form answers" but isn't the named one. */
  const other = await grantedOnly("Diego", "Flores", "approve-form-answers");
  const ana = await person("Ana", "Adams");
  const ben = await person("Ben", "Brown");
  const cy = await person("Cy", "Clark");

  /** A task done by a form, for Ana, Ben and Cy, with its two questions. */
  const formTask = async (over: Record<string, unknown> = {}) => {
    const made = await actions.createTask(db, who(maker), {
      title: "Risk waiver",
      termId: term.id,
      dueOn: "2027-03-19",
      how: "form",
      approverMemberId: approver.id,
      audience: { memberIds: [ana.id, ben.id, cy.id] },
      ...over,
    });
    expect(made.ok, messages(made)).toBe(true);
    const taskId = made.data.id as string;
    const saved = await actions.saveForm(db, who(maker), {
      taskId,
      sections: [],
      questions: [
        { kind: "short", label: "Full name", required: true },
        {
          kind: "checkboxes",
          label: "Days you can come",
          options: [{ label: "Mon" }, { label: "Tue" }],
        },
      ],
    });
    expect(saved.ok, messages(saved)).toBe(true);
    const form = await tasks.getTaskForm(
      db,
      await loadAccess(db, maker.id),
      taskId,
    );
    const [nameId, daysId] = form.questions.map((q: any) => q.id as string);
    return { taskId, nameId: nameId!, daysId: daysId! };
  };
  type Task = Awaited<ReturnType<typeof formTask>>;

  /** The member sends their form in, at `when`. */
  const send = async (task: Task, m: Id, name = "Ana Adams", when = SENT) => {
    at(when);
    const r = await actions.submitForm(db, who(m), {
      taskId: task.taskId,
      answers: { [task.nameId]: name, [task.daysId]: ["Mon", "Tue"] },
    });
    at(PINNED);
    expect(r.ok, messages(r)).toBe(true);
  };

  const approve = (
    task: { taskId: string },
    m: Id,
    by: Id | null = approver,
    extra: Record<string, unknown> = {},
  ) =>
    actions.approveSubmission(db, by && who(by), {
      taskId: task.taskId,
      memberId: m.id,
      ...extra,
    });
  const sendBack = (
    task: { taskId: string },
    m: Id,
    by: Id | null = approver,
    extra: Record<string, unknown> = {},
  ) =>
    actions.sendBackSubmission(db, by && who(by), {
      taskId: task.taskId,
      memberId: m.id,
      note: NOTE,
      ...extra,
    });
  const reopen = (task: { taskId: string }, m: Id, by: Id | null = approver) =>
    actions.reopenSubmission(db, by && who(by), {
      taskId: task.taskId,
      memberId: m.id,
    });
  const download = (
    task: { taskId: string },
    by: Id,
    filter?: Record<string, unknown>,
  ) =>
    actions.downloadSubmissions(db, who(by), { taskId: task.taskId, filter });
  /** The downloaded file read the way a spreadsheet would. */
  const file = async (
    task: { taskId: string },
    by: Id,
    filter?: Record<string, unknown>,
  ) => {
    const r = await download(task, by, filter);
    expect(r.ok, messages(r)).toBe(true);
    const parsed = Papa.parse<string[]>(
      (r.data.csv as string).replace(/^\uFEFF/, ""),
      { skipEmptyLines: true },
    );
    const [header, ...body] = parsed.data;
    return {
      fileName: r.data.fileName as string,
      header: header!,
      rows: body.map((cells) =>
        Object.fromEntries(header!.map((h, i) => [h, cells[i]!])),
      ) as Record<string, string>[],
    };
  };

  const submission = async (task: { taskId: string }, m: Id) =>
    (
      await db
        .select()
        .from(s.taskSubmissions)
        .where(
          and(
            eq(s.taskSubmissions.taskId, task.taskId),
            eq(s.taskSubmissions.memberId, m.id),
          ),
        )
    )[0] as any;
  const completions = async (task: { taskId: string }) =>
    (
      (await db
        .select()
        .from(s.taskCompletions)
        .where(eq(s.taskCompletions.taskId, task.taskId))) as {
        memberId: string;
      }[]
    ).map((c) => c.memberId);
  const told = async (m: Id, kind: string) =>
    (await db
      .select()
      .from(s.notifications)
      .where(
        and(eq(s.notifications.memberId, m.id), eq(s.notifications.kind, kind)),
      )) as any[];
  const sentence = (notification: { parts: { text: string }[] }) =>
    notification.parts.map((p) => p.text).join("");
  const audits = async () =>
    ((await db.select().from(s.auditLog)) as unknown[]).length;
  const states = async (task: { taskId: string }) =>
    (await tasks.whosDone(db, await tasks.getTask(db, task.taskId))).map(
      (r: any) => [r.member.name, r.state],
    );
  const access = (m: Id) => loadAccess(db, m.id);

  return {
    db,
    s,
    at,
    insert,
    term,
    clearSwitches,
    person,
    grantedOnly,
    actions,
    tasks,
    who,
    access,
    maker,
    approver,
    other,
    ana,
    ben,
    cy,
    formTask,
    send,
    approve,
    sendBack,
    reopen,
    download,
    file,
    submission,
    completions,
    told,
    sentence,
    audits,
    states,
  };
}

/** A form task with Ana's answers waiting. */
async function waiting() {
  const w = await world();
  const task = await w.formTask();
  await w.send(task, w.ana);
  return { w, task };
}

// ---- seeing the submissions --------------------------------------------------

describe("Seeing a task's submissions", () => {
  it("Confirm anyone with 'Approve form answers' gets every member's submission with its state, when it was sent and its answers", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ben, "Ben Brown");
    await w.send(task, w.cy, "Cy Clark");
    expect((await w.approve(task, w.ben)).ok).toBe(true);
    expect((await w.sendBack(task, w.cy, w.other)).ok).toBe(true);

    for (const reader of [w.approver, w.other]) {
      const list = await w.tasks.listSubmissions(
        w.db,
        await w.access(reader),
        task.taskId,
      );
      const by = Object.fromEntries(list.map((x: any) => [x.name, x]));
      expect(Object.keys(by).sort()).toEqual([
        "Ana Adams",
        "Ben Brown",
        "Cy Clark",
      ]);
      expect(by["Ana Adams"]).toMatchObject({
        memberId: w.ana.id,
        state: "submitted",
        decidedBy: null,
        decidedAt: null,
        answers: {
          [task.nameId]: "Ana Adams",
          [task.daysId]: ["Mon", "Tue"],
        },
      });
      expect(iso(by["Ana Adams"].submittedAt)).toBe(iso(SENT));
      expect(by["Ben Brown"]).toMatchObject({
        state: "approved",
        decidedBy: "Priya Raman",
      });
      expect(iso(by["Ben Brown"].decidedAt)).toBe(iso(PINNED));
      expect(by["Cy Clark"]).toMatchObject({
        state: "sent-back",
        decidedBy: "Diego Flores",
      });
    }
    const one = await w.tasks.getSubmission(
      w.db,
      await w.access(w.other),
      task.taskId,
      w.ben.id,
    );
    expect(one).toMatchObject({
      memberId: w.ben.id,
      name: "Ben Brown",
      state: "approved",
      decidedBy: "Priya Raman",
    });
  });

  it("Confirm nobody without 'Approve form answers' can read the submissions, and a member who sent nothing has none", async () => {
    const { w, task } = await waiting();
    for (const reader of [w.maker, w.ana, w.ben]) {
      const access = await w.access(reader);
      expect(
        await w.tasks.listSubmissions(w.db, access, task.taskId),
      ).toBeNull();
      expect(
        await w.tasks.getSubmission(w.db, access, task.taskId, w.ana.id),
      ).toBeNull();
    }
    expect(
      await w.tasks.getSubmission(
        w.db,
        await w.access(w.approver),
        task.taskId,
        w.ben.id,
      ),
    ).toBeNull();
  });

  it("Confirm someone with only 'Approve form answers' finds every form task of the term on Manage requirements, whoever made it, and no other task", async () => {
    const w = await world();
    await w.formTask();
    const tick = await w.actions.createTask(w.db, w.who(w.maker), {
      title: "Bring a photo",
      termId: w.term.id,
      dueOn: "2027-03-19",
      audience: { memberIds: [w.ana.id] },
    });
    expect(tick.ok).toBe(true);
    const fall = await w.insert(w.s.terms, {
      name: "Fall 2026",
      startsOn: "2026-08-24",
      endsOn: "2026-12-18",
    });
    await w.insert(w.s.tasks, {
      title: "Last term's waiver",
      termId: fall.id,
      dueOn: "2026-09-01",
      how: "form",
      createdByMemberId: w.maker.id,
    });
    const titles = async (who: Id) => {
      const r = await w.actions.viewManagedTasks(w.db, w.who(who), {
        termId: w.term.id,
      });
      expect(r.ok, messages(r)).toBe(true);
      return r.data.map((t: any) => t.title).sort();
    };
    expect(await titles(w.other)).toEqual(["Risk waiver"]);

    // With "Create tasks" too: their own tasks, the term's dues task while dues
    // are on, and every form task.
    const both = await w.grantedOnly(
      "Bo",
      "Both",
      "create-tasks",
      "approve-form-answers",
    );
    const own = await w.actions.createTask(w.db, w.who(both), {
      title: "Sign up for dinner",
      termId: w.term.id,
      dueOn: "2027-03-19",
      audience: { memberIds: [w.ana.id] },
    });
    expect(own.ok).toBe(true);
    expect(await titles(both)).toEqual(["Risk waiver", "Sign up for dinner"]);
    // "Create tasks" alone gets the tasks they set and, while dues are on, the
    // term's dues task, but no one else's form tasks.
    expect(await titles(w.maker)).toEqual(["Bring a photo", "Risk waiver"]);
    expect(
      await w.actions.viewManagedTasks(w.db, w.who(w.ana), {
        termId: w.term.id,
      }),
    ).toEqual({ ok: false, error: "forbidden" });
  });

  it("Confirm the menu shows Manage requirements to someone with 'Approve form answers' while the form builder is on, and not while it's off", async () => {
    const { buildMenu } = await load("@root/server/menu.ts");
    const labels = (permission: string, on: string[]) =>
      buildMenu({
        isAdmin: false,
        can: (p: string) => p === permission,
        isOn: (f: string) => on.includes(f),
      }).flatMap((g: any) => g.items.map((i: any) => i.label));
    const shows = (permission: string, on: string[]) =>
      labels(permission, on).includes("Manage requirements");
    expect(
      shows("approve-form-answers", ["requirements", "form-builder"]),
    ).toBe(true);
    expect(shows("approve-form-answers", ["requirements", "tasks"])).toBe(
      false,
    );
    // "Create tasks" still follows the tasks switch.
    expect(shows("create-tasks", ["requirements", "tasks"])).toBe(true);
    expect(shows("create-tasks", ["requirements", "form-builder"])).toBe(false);
  });
});

// ---- approving and sending back ----------------------------------------------

describe("Approving a submission", () => {
  it("Confirm approving a waiting submission records who and when, and ticks off that member's task only", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ben, "Ben Brown");
    const before = await w.audits();
    const r = await w.approve(task, w.ana);
    expect(r.ok, messages(r)).toBe(true);
    const row = await w.submission(task, w.ana);
    expect(row).toMatchObject({
      state: "approved",
      decidedByMemberId: w.approver.id,
    });
    expect(iso(row.decidedAt)).toBe(iso(PINNED));
    expect(await w.completions(task)).toEqual([w.ana.id]);
    expect(await w.states(task)).toEqual([
      ["Ana Adams", "done"],
      ["Ben Brown", "waiting-for-approval"],
      ["Cy Clark", "not-yet-due"],
    ]);
    expect(await w.audits()).toBe(before + 1);
  });

  it("Confirm someone with 'Approve form answers' who isn't the named approver can approve or send back, and it's recorded as theirs", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ben, "Ben Brown");
    expect((await w.approve(task, w.ana, w.other)).ok).toBe(true);
    expect((await w.sendBack(task, w.ben, w.other)).ok).toBe(true);
    expect((await w.submission(task, w.ana)).decidedByMemberId).toBe(
      w.other.id,
    );
    expect((await w.submission(task, w.ben)).decidedByMemberId).toBe(
      w.other.id,
    );
  });

  it("Confirm sending a submission back keeps the note, records who and when, and leaves the task unticked until new answers are approved", async () => {
    const { w, task } = await waiting();
    const before = await w.audits();
    const r = await w.sendBack(task, w.ana);
    expect(r.ok, messages(r)).toBe(true);
    const row = await w.submission(task, w.ana);
    expect(row).toMatchObject({
      state: "sent-back",
      note: NOTE,
      decidedByMemberId: w.approver.id,
    });
    expect(iso(row.decidedAt)).toBe(iso(PINNED));
    expect(await w.completions(task)).toEqual([]);
    expect(await w.audits()).toBe(before + 1);

    await w.send(task, w.ana, "Ana B. Adams", LATER);
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    expect(await w.completions(task)).toEqual([w.ana.id]);
  });

  it("Confirm sending back with an empty note is refused on the note and changes nothing", async () => {
    const { w, task } = await waiting();
    for (const note of ["", "   "]) {
      const r = await w.sendBack(task, w.ana, w.approver, { note });
      expect(r.ok, messages(r)).toBe(false);
      expect(r.error).toBe("invalid-input");
      expect(r.fieldErrors).toHaveProperty("note");
    }
    expect((await w.submission(task, w.ana)).state).toBe("submitted");
    expect(await w.told(w.ana, "form-sent-back")).toEqual([]);
  });

  it("Confirm someone without 'Approve form answers' is refused when they approve, send back or reopen, and nothing changes", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ben, "Ben Brown");
    expect((await w.approve(task, w.ben)).ok).toBe(true);
    const rows = [
      await w.submission(task, w.ana),
      await w.submission(task, w.ben),
    ];
    const before = await w.audits();
    const csv = await w.grantedOnly("Cam", "Csv", "download-csvs");
    for (const who of [w.maker, csv, w.ana, w.cy]) {
      for (const r of [
        await w.approve(task, w.ana, who),
        await w.sendBack(task, w.ana, who),
        await w.reopen(task, w.ben, who),
      ]) {
        expect(r).toEqual({ ok: false, error: "forbidden" });
      }
    }
    expect((await w.approve(task, w.ana, null)).error).toBe("not-signed-in");
    expect([
      await w.submission(task, w.ana),
      await w.submission(task, w.ben),
    ]).toEqual(rows);
    expect(await w.completions(task)).toEqual([w.ben.id]);
    expect(await w.audits()).toBe(before);
  });

  it("Confirm a submission that doesn't exist is not found", async () => {
    const { w, task } = await waiting();
    const missing = { ok: false, error: "not-found" };
    expect(await w.approve(task, w.ben)).toEqual(missing);
    expect(await w.sendBack(task, w.ben)).toEqual(missing);
    expect(await w.reopen(task, w.ben)).toEqual(missing);
    expect(await w.approve({ taskId: NOWHERE }, w.ana)).toEqual(missing);
  });

  it("Confirm only a waiting submission can be approved or sent back", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ben, "Ben Brown");
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    expect((await w.sendBack(task, w.ben)).ok).toBe(true);
    for (const m of [w.ana, w.ben]) {
      const row = await w.submission(task, m);
      for (const r of [
        await w.approve(task, m, w.other),
        await w.sendBack(task, m, w.other),
      ]) {
        expect(r).toEqual({ ok: false, error: "closed" });
      }
      expect(await w.submission(task, m)).toEqual(row);
    }
    expect(await w.completions(task)).toEqual([w.ana.id]);
    expect(await w.told(w.ana, "form-approved")).toHaveLength(1);
    expect(await w.told(w.ben, "form-sent-back")).toHaveLength(1);
  });

  it("Confirm nobody approves or sends back answers that changed after their page was read", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ana, "Ana B. Adams", "2027-02-09T18:00:00Z");
    const stale = { submittedAt: iso(SENT) };
    const closed = { ok: false, error: "closed" };
    expect(await w.approve(task, w.ana, w.approver, stale)).toEqual(closed);
    expect(await w.sendBack(task, w.ana, w.approver, stale)).toEqual(closed);
    expect((await w.submission(task, w.ana)).state).toBe("submitted");
    expect(await w.completions(task)).toEqual([]);
    const fresh = { submittedAt: iso("2027-02-09T18:00:00Z") };
    const r = await w.approve(task, w.ana, w.approver, fresh);
    expect(r.ok, messages(r)).toBe(true);
  });

  it("Confirm two approvals at once leave one completion and tell the member once", async () => {
    const { w, task } = await waiting();
    const results = await Promise.all([
      w.approve(task, w.ana, w.approver),
      w.approve(task, w.ana, w.other),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, error: "closed" });
    expect(await w.completions(task)).toEqual([w.ana.id]);
    expect(await w.told(w.ana, "form-approved")).toHaveLength(1);
  });

  it("Confirm a member can't tick or untick a task done by a form themselves", async () => {
    const { w, task } = await waiting();
    const forbidden = { ok: false, error: "forbidden" };
    const tick = (m: Id) =>
      w.actions.markTaskDone(w.db, w.who(m), { id: task.taskId });
    const untick = (m: Id) =>
      w.actions.markTaskNotDone(w.db, w.who(m), { id: task.taskId });
    // Nothing sent, and waiting for approval.
    for (const m of [w.ben, w.ana]) expect(await tick(m)).toEqual(forbidden);
    expect(await w.completions(task)).toEqual([]);
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    expect(await untick(w.ana)).toEqual(forbidden);
    expect(await w.completions(task)).toEqual([w.ana.id]);
  });
});

// ---- the record --------------------------------------------------------------

describe("What is kept of a decision", () => {
  it("Confirm the audit log entries for approving, sending back and reopening say whose answers they were", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ben, "Ben Brown");
    const entries = async () =>
      (await w.db.select().from(w.s.auditLog)) as {
        id: string;
        recordName: string;
      }[];
    /** The names on the entries one action adds. */
    const added = async (act: () => Promise<{ ok: boolean }>) => {
      const before = new Set((await entries()).map((e) => e.id));
      const r = await act();
      expect(r.ok, messages(r)).toBe(true);
      return (await entries())
        .filter((e) => !before.has(e.id))
        .map((e) => e.recordName);
    };
    expect(await added(() => w.approve(task, w.ana))).toEqual([
      "Risk waiver for Ana Adams",
    ]);
    expect(await added(() => w.sendBack(task, w.ben))).toEqual([
      "Risk waiver for Ben Brown",
    ]);
    expect(await added(() => w.reopen(task, w.ana))).toEqual([
      "Risk waiver for Ana Adams",
    ]);
  });
});

// ---- changing how a task is done ----------------------------------------------

describe("Changing how a task is done", () => {
  it("Confirm a ticked task changed to a form task has nobody done until approved, and keeps who was approved through later saves, even a change to a tick task and back", async () => {
    const w = await world();
    const fields = {
      title: "Risk waiver",
      termId: w.term.id,
      dueOn: "2027-03-19",
      audience: { memberIds: [w.ana.id, w.ben.id] },
    };
    const made = await w.actions.createTask(w.db, w.who(w.maker), fields);
    expect(made.ok, messages(made)).toBe(true);
    const task = { taskId: made.data.id as string };
    for (const m of [w.ana, w.ben]) {
      const r = await w.actions.markTaskDone(w.db, w.who(m), {
        id: task.taskId,
      });
      expect(r.ok, messages(r)).toBe(true);
    }
    expect(await w.completions(task)).toHaveLength(2);

    const save = async (over: Record<string, unknown> = {}) => {
      const r = await w.actions.updateTask(w.db, w.who(w.maker), {
        ...fields,
        id: task.taskId,
        how: "form",
        approverMemberId: w.approver.id,
        ...over,
      });
      expect(r.ok, messages(r)).toBe(true);
    };
    await save();
    expect(await w.completions(task)).toEqual([]);
    expect(await w.states(task)).toEqual([
      ["Ana Adams", "not-yet-due"],
      ["Ben Brown", "not-yet-due"],
    ]);

    const saved = await w.actions.saveForm(w.db, w.who(w.maker), {
      taskId: task.taskId,
      sections: [],
      questions: [{ kind: "short", label: "Full name" }],
    });
    expect(saved.ok, messages(saved)).toBe(true);
    const form = await w.tasks.getTaskForm(
      w.db,
      await w.access(w.maker),
      task.taskId,
    );
    const sent = await w.actions.submitForm(w.db, w.who(w.ana), {
      taskId: task.taskId,
      answers: { [form.questions[0].id]: "Ana Adams" },
    });
    expect(sent.ok, messages(sent)).toBe(true);
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    await save({ title: "Risk waiver, new title" });
    expect(await w.completions(task)).toEqual([w.ana.id]);

    // Ticked off by hand while it's a tick task, then a form again: only the
    // approval counts.
    await save({ how: "tick", approverMemberId: null });
    const ticked = await w.actions.markTaskDone(w.db, w.who(w.ben), {
      id: task.taskId,
    });
    expect(ticked.ok, messages(ticked)).toBe(true);
    expect(await w.completions(task)).toContain(w.ben.id);
    await save();
    expect(await w.completions(task)).toEqual([w.ana.id]);
    expect(await w.states(task)).toEqual([
      ["Ana Adams", "done"],
      ["Ben Brown", "not-yet-due"],
    ]);
  });

  it("Confirm an approved member who unticks while the task is ticked off by hand is done again, as of their approval, once it is a form task again", async () => {
    const { w, task } = await waiting();
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    const save = async (how: "tick" | "form") => {
      const r = await w.actions.updateTask(w.db, w.who(w.maker), {
        id: task.taskId,
        title: "Risk waiver",
        termId: w.term.id,
        dueOn: "2027-03-19",
        how,
        approverMemberId: w.approver.id,
        audience: { memberIds: [w.ana.id, w.ben.id, w.cy.id] },
      });
      expect(r.ok, messages(r)).toBe(true);
    };

    w.at(LATER);
    await save("tick");
    const unticked = await w.actions.markTaskNotDone(w.db, w.who(w.ana), {
      id: task.taskId,
    });
    expect(unticked.ok, messages(unticked)).toBe(true);
    const ticked = await w.actions.markTaskDone(w.db, w.who(w.ben), {
      id: task.taskId,
    });
    expect(ticked.ok, messages(ticked)).toBe(true);
    expect(await w.completions(task)).toEqual([w.ben.id]);

    w.at("2027-02-12T20:00:00Z");
    await save("form");
    expect(await w.completions(task)).toEqual([w.ana.id]);
    expect(await w.states(task)).toEqual([
      ["Ana Adams", "done"],
      ["Ben Brown", "not-yet-due"],
      ["Cy Clark", "not-yet-due"],
    ]);
    const [ana] = await w.tasks.whosDone(
      w.db,
      await w.tasks.getTask(w.db, task.taskId),
    );
    expect(iso(ana.doneAt)).toBe(iso(PINNED));
  });
});

describe("Saying what changing a task to a form would untick", () => {
  /** A tick task for Ana, Ben and Cy, ticked by Ana and Ben. */
  async function ticked() {
    const w = await world();
    const fields = {
      title: "Risk waiver",
      termId: w.term.id,
      dueOn: "2027-03-19",
      audience: { memberIds: [w.ana.id, w.ben.id, w.cy.id] },
    };
    const made = await w.actions.createTask(w.db, w.who(w.maker), fields);
    expect(made.ok, messages(made)).toBe(true);
    const taskId = made.data.id as string;
    const tick = async (m: { id: string }) => {
      const r = await w.actions.markTaskDone(w.db, w.who(m), { id: taskId });
      expect(r.ok, messages(r)).toBe(true);
    };
    await tick(w.ana);
    await tick(w.ben);
    const ticks = async (
      how?: "tick" | "form",
      memberIds = fields.audience.memberIds,
    ) => {
      const r = await w.actions.describeAudienceChange(w.db, w.who(w.maker), {
        id: taskId,
        termId: w.term.id,
        audience: { memberIds },
        how,
      });
      expect(r.ok, messages(r)).toBe(true);
      return r.data.ticks as number;
    };
    const save = async (how: "tick" | "form") => {
      const r = await w.actions.updateTask(w.db, w.who(w.maker), {
        ...fields,
        id: taskId,
        how,
        approverMemberId: how === "form" ? w.approver.id : null,
      });
      expect(r.ok, messages(r)).toBe(true);
    };
    return { w, task: { taskId }, tick, ticks, save };
  }

  it("Confirm becoming a form says how many members' ticks would go, and nothing is removed by asking", async () => {
    const t = await ticked();
    const before = await t.w.audits();

    expect(await t.ticks("form")).toBe(2);
    expect(await t.ticks("tick")).toBe(0);
    expect(await t.ticks()).toBe(0);
    // Ben leaving in the same save loses his tick too.
    expect(await t.ticks("form", [t.w.ana.id, t.w.cy.id])).toBe(2);

    expect(await t.w.completions(t.task)).toHaveLength(2);
    expect(await t.w.audits()).toBe(before);
  });

  it("Confirm a task that's already a form has no ticks to lose, and one going back to a form doesn't count members approved before", async () => {
    const t = await ticked();
    await t.save("form");
    expect(await t.ticks("form")).toBe(0);

    const saved = await t.w.actions.saveForm(t.w.db, t.w.who(t.w.maker), {
      taskId: t.task.taskId,
      sections: [],
      questions: [{ kind: "short", label: "Full name" }],
    });
    expect(saved.ok, messages(saved)).toBe(true);
    const form = await t.w.tasks.getTaskForm(
      t.w.db,
      await t.w.access(t.w.maker),
      t.task.taskId,
    );
    const sent = await t.w.actions.submitForm(t.w.db, t.w.who(t.w.ana), {
      taskId: t.task.taskId,
      answers: { [form.questions[0].id]: "Ana Adams" },
    });
    expect(sent.ok, messages(sent)).toBe(true);
    expect((await t.w.approve(t.task, t.w.ana)).ok).toBe(true);

    await t.save("tick");
    await t.tick(t.w.ben);
    await t.tick(t.w.cy);
    expect(await t.w.completions(t.task)).toHaveLength(3);
    expect(await t.ticks("form")).toBe(2);
  });
});

// ---- where a member's answers stand ------------------------------------------

describe("A member's own tasks while their form is reviewed", () => {
  const DUE_SOON = "2027-03-15T20:00:00Z";
  const PAST_DUE = "2027-03-22T20:00:00Z";
  // The day after the term's last, when a task due inside it has closed.
  const CLOSED = "2027-05-15T20:00:00Z";

  const waits = { state: "submitted", at: new Date(SENT) };
  const back = { state: "sent-back", at: new Date(PINNED) };
  type World = Awaited<ReturnType<typeof world>>;
  const lists = (w: World, m: { id: string }) =>
    w.tasks.listOwnTasks(w.db, m.id, { termId: w.term.id });
  /** The member's one task, and which tab it's in. */
  const only = async (w: World, m: { id: string }) => {
    const found = Object.entries(await lists(w, m)).flatMap(([tab, tasks]) =>
      (tasks as any[]).map((t) => [tab, t.state, t.answers]),
    );
    expect(found).toHaveLength(1);
    return found[0];
  };

  it("Confirm answers waiting for approval keep the task open in To do, never due soon or overdue, until it closes", async () => {
    const { w } = await waiting();

    for (const when of [PINNED, DUE_SOON, PAST_DUE]) {
      w.at(when);
      expect(await only(w, w.ana), when).toEqual(["todo", "open", waits]);
    }
    // Ben has sent nothing, so his is overdue by its date.
    expect(await only(w, w.ben)).toEqual(["todo", "overdue", null]);

    w.at(CLOSED);
    expect(await only(w, w.ana)).toEqual(["closed", "closed", waits]);
  });

  it("Confirm answers sent back leave the task due soon, overdue or closed by its date, as if unsent", async () => {
    const { w, task } = await waiting();
    expect((await w.sendBack(task, w.ana)).ok).toBe(true);

    expect(await only(w, w.ana)).toEqual(["todo", "open", back]);
    w.at(DUE_SOON);
    expect(await only(w, w.ana)).toEqual(["todo", "due-soon", back]);
    w.at(PAST_DUE);
    expect(await only(w, w.ana)).toEqual(["todo", "overdue", back]);
    w.at(CLOSED);
    expect((await only(w, w.ana))!.slice(0, 2)).toEqual(["closed", "closed"]);

    // Sent again, it waits once more.
    w.at(PAST_DUE);
    await w.send(task, w.ana, "Ana B. Adams", PAST_DUE);
    w.at(PAST_DUE);
    expect(await only(w, w.ana)).toEqual([
      "todo",
      "open",
      { state: "submitted", at: new Date(PAST_DUE) },
    ]);
  });

  it("Confirm approved answers leave the task done, and a task that isn't a form or has nothing sent has no answers", async () => {
    const { w, task } = await waiting();
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    expect((await only(w, w.ana))!.slice(0, 2)).toEqual(["done", "done"]);

    const made = await w.actions.createTask(w.db, w.who(w.maker), {
      title: "Bring your pin",
      termId: w.term.id,
      dueOn: "2027-03-19",
      audience: { memberIds: [w.ben.id] },
    });
    expect(made.ok, messages(made)).toBe(true);
    expect(
      (await lists(w, w.ben)).todo.map((t: any) => [t.title, t.answers]),
    ).toEqual([
      ["Bring your pin", null],
      ["Risk waiver", null],
    ]);
  });

  it("Confirm a form waiting for approval comes last in To do, after the overdue tasks and those not due yet, though it was due first", async () => {
    const { w } = await waiting();
    const made = await w.actions.createTask(w.db, w.who(w.maker), {
      title: "Bring your pin",
      termId: w.term.id,
      dueOn: "2027-03-20",
      audience: { memberIds: [w.ana.id] },
    });
    expect(made.ok, messages(made)).toBe(true);
    const later = await w.actions.createTask(w.db, w.who(w.maker), {
      title: "Sign the pledge",
      termId: w.term.id,
      dueOn: "2027-04-30",
      audience: { memberIds: [w.ana.id] },
    });
    expect(later.ok, messages(later)).toBe(true);

    w.at(PAST_DUE);

    expect(
      (await lists(w, w.ana)).todo.map((t: any) => [t.title, t.state]),
    ).toEqual([
      ["Bring your pin", "overdue"],
      ["Sign the pledge", "open"],
      ["Risk waiver", "open"],
    ]);
  });
});

// ---- telling people ----------------------------------------------------------

describe("Telling the approver and the member", () => {
  it("Confirm sending a form tells the task's named approver, and the notification opens that submission", async () => {
    const { w, task } = await waiting();
    const got = await w.told(w.approver, "form-to-approve");
    expect(got).toHaveLength(1);
    expect(w.sentence(got[0])).toBe(
      "Ana Adams sent Risk waiver for your approval.",
    );
    expect(got[0].href).toBe(`/tasks/${task.taskId}/members/${w.ana.id}`);
    expect(await w.told(w.other, "form-to-approve")).toEqual([]);
  });

  it("Confirm approving tells the member their form was approved", async () => {
    const { w, task } = await waiting();
    expect((await w.approve(task, w.ana, w.other)).ok).toBe(true);
    const got = await w.told(w.ana, "form-approved");
    expect(got).toHaveLength(1);
    expect(w.sentence(got[0])).toBe("Your Risk waiver was approved.");
    expect(got[0]).toMatchObject({
      category: "tasks",
      icon: "circle-check",
      href: `/tasks/${task.taskId}`,
    });
    expect(await w.told(w.ana, "form-sent-back")).toEqual([]);
    expect(await w.told(w.ben, "form-approved")).toEqual([]);
  });

  it("Confirm sending back tells the member who sent it back, with the note, every time", async () => {
    const { w, task } = await waiting();
    expect((await w.sendBack(task, w.ana, w.other)).ok).toBe(true);
    const got = await w.told(w.ana, "form-sent-back");
    expect(got).toHaveLength(1);
    expect(w.sentence(got[0])).toMatch(
      /^Diego Flores sent back your Risk waiver: ["“]Sign page 2 too\.["”]$/,
    );
    expect(got[0]).toMatchObject({
      category: "tasks",
      icon: "circle-alert",
      href: `/tasks/${task.taskId}`,
    });

    await w.send(task, w.ana, "Ana B. Adams", LATER);
    w.at("2027-02-12T20:00:00Z");
    expect((await w.sendBack(task, w.ana, w.other)).ok).toBe(true);
    expect(await w.told(w.ana, "form-sent-back")).toHaveLength(2);
  });
});

// ---- reopening ---------------------------------------------------------------

describe("Reopening an approved submission", () => {
  it("Confirm reopening puts the submission back to waiting with its answers and unticks the task", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ben, "Ben Brown");
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    expect((await w.approve(task, w.ben)).ok).toBe(true);
    const before = await w.audits();

    w.at(LATER);
    const r = await w.reopen(task, w.ana, w.other);
    expect(r.ok, messages(r)).toBe(true);
    const row = await w.submission(task, w.ana);
    expect(row).toMatchObject({
      state: "submitted",
      decidedByMemberId: null,
      decidedAt: null,
      answers: { [task.nameId]: "Ana Adams" },
    });
    expect(iso(row.submittedAt)).toBe(iso(SENT));
    expect(await w.completions(task)).toEqual([w.ben.id]);
    expect((await w.states(task))[0]).toEqual([
      "Ana Adams",
      "waiting-for-approval",
    ]);
    expect(await w.audits()).toBe(before + 1);

    // It can be decided again, and the member is told again.
    w.at("2027-02-12T20:00:00Z");
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    expect(await w.completions(task)).toHaveLength(2);
    expect(await w.told(w.ana, "form-approved")).toHaveLength(2);
  });

  it("Confirm only an approved submission can be reopened", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ben, "Ben Brown");
    expect((await w.sendBack(task, w.ben)).ok).toBe(true);
    for (const m of [w.ana, w.ben]) {
      const row = await w.submission(task, m);
      expect(await w.reopen(task, m)).toEqual({ ok: false, error: "closed" });
      expect(await w.submission(task, m)).toEqual(row);
    }
  });

  it("Confirm reopening works through the term's last day and is refused after the term ends, even for a task due later", async () => {
    const w = await world();
    const early = await w.formTask();
    const late = await w.formTask({
      title: "Summer form",
      dueOn: "2027-05-30",
    });
    for (const task of [early, late]) {
      await w.send(task, w.ana);
      expect((await w.approve(task, w.ana)).ok).toBe(true);
    }
    // 9 PM on the term's last day in Pacific time, already the next day in UTC.
    w.at("2027-05-15T04:00:00Z");
    expect((await w.reopen(early, w.ana)).ok).toBe(true);
    expect((await w.approve(early, w.ana)).ok).toBe(true);

    w.at("2027-05-15T20:00:00Z");
    // Grants count only inside a term, so the reviewer holds theirs in the next.
    const summer = await w.insert(w.s.terms, {
      name: "Summer 2027",
      startsOn: "2027-05-15",
      endsOn: "2027-08-15",
    });
    await w.db.update(w.s.terms).set({ isCurrent: false });
    await w.db
      .update(w.s.terms)
      .set({ isCurrent: true })
      .where(eq(w.s.terms.id, summer.id));
    const [grant] = await w.db
      .select()
      .from(w.s.grants)
      .where(eq(w.s.grants.memberId, w.approver.id));
    await w.insert(w.s.grants, {
      roleId: grant.roleId,
      termId: summer.id,
      memberId: w.approver.id,
    });

    for (const task of [early, late]) {
      expect(await w.reopen(task, w.ana)).toEqual({
        ok: false,
        error: "closed",
      });
      expect((await w.submission(task, w.ana)).state).toBe("approved");
      expect(await w.completions(task)).toEqual([w.ana.id]);
    }
  });
});

describe("Telling a member their approval was taken back", () => {
  const emails = async (w: Awaited<ReturnType<typeof world>>, id: string) =>
    (await w.db.select().from(w.s.outbox)).filter(
      (row: any) => row.key === `notification-email:${id}`,
    );

  it("Confirm reopening tells the member, every time, with a notification that opens their task", async () => {
    const { w, task } = await waiting();
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    w.at(LATER);
    expect((await w.reopen(task, w.ana, w.other)).ok).toBe(true);

    const got = await w.told(w.ana, "form-reopened");
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({
      category: "tasks",
      icon: "rotate-ccw",
      href: `/tasks/${task.taskId}`,
    });
    expect(w.sentence(got[0])).toBe(
      "Diego Flores reopened your Risk waiver. It's waiting for approval again.",
    );
    expect(
      got[0].parts.filter((p: any) => p.bold).map((p: any) => p.text),
    ).toEqual(["Diego Flores", "Risk waiver"]);
    expect(await w.told(w.ben, "form-reopened")).toEqual([]);
    // Email is off for these to start.
    expect(await emails(w, got[0].id)).toEqual([]);

    w.at("2027-02-12T20:00:00Z");
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    w.at("2027-02-13T20:00:00Z");
    expect((await w.reopen(task, w.ana)).ok).toBe(true);
    expect(await w.told(w.ana, "form-reopened")).toHaveLength(2);
  });

  it("Confirm a member with email on for their forms' decisions is emailed about a reopening too", async () => {
    const { w, task } = await waiting();
    const settings = await load(
      "@root/server/actions/notification-settings.ts",
    );
    await w.insert(w.s.featureSwitches, {
      name: "notifications",
      state: "everyone",
    });
    await w.clearSwitches();
    const chosen = await settings.setNotificationChoice(w.db, w.who(w.ana), {
      kind: "form-answered",
      channel: "email",
      on: true,
    });
    expect(chosen.ok, messages(chosen)).toBe(true);
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    w.at(LATER);
    expect((await w.reopen(task, w.ana)).ok).toBe(true);

    const [got] = await w.told(w.ana, "form-reopened");
    expect(got, "the member was told").toBeDefined();
    const queued = await emails(w, got.id);
    expect(queued).toHaveLength(1);
    expect(queued[0].payload.subject).toBe(
      "Risk waiver is waiting for approval again",
    );
  });

  it("Confirm the settings row for a form's decisions says reopening is one of them", async () => {
    const { SETTING_KINDS } = await load("@root/server/notifications/kinds.ts");
    const row = SETTING_KINDS.find((k: any) => k.id === "form-answered");
    expect(row.detail).toBe("Or reopened after it was approved");
  });

  it("Confirm a reviewer who reopens their own approval isn't told", async () => {
    const w = await world();
    const task = await w.formTask({
      audience: { memberIds: [w.other.id, w.ana.id] },
    });
    await w.send(task, w.other, "Diego Flores");
    expect((await w.approve(task, w.other)).ok).toBe(true);
    await w.send(task, w.ana);
    expect((await w.approve(task, w.ana)).ok).toBe(true);
    w.at(LATER);

    expect((await w.reopen(task, w.other, w.other)).ok).toBe(true);
    expect(await w.told(w.other, "form-reopened")).toEqual([]);
    // Someone else's is still told, so the silence above means something.
    expect((await w.reopen(task, w.ana, w.other)).ok).toBe(true);
    expect(await w.told(w.ana, "form-reopened")).toHaveLength(1);
  });
});

// ---- downloading -------------------------------------------------------------

describe("Downloading the submissions", () => {
  it("Confirm the file has a row for every member the table shows, with their status and a column for each question", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ben, "Ben Brown");
    expect((await w.approve(task, w.ben)).ok).toBe(true);

    const f = await w.file(task, w.approver);
    expect(f.fileName).toMatch(/\.csv$/);
    expect(f.header.slice(0, 2)).toEqual(["Member", "Status"]);
    expect(f.header.indexOf("Full name")).toBeGreaterThan(1);
    expect(f.header.indexOf("Days you can come")).toBeGreaterThan(
      f.header.indexOf("Full name"),
    );
    expect(f.rows.map((r) => [r.Member, r.Status, r["Full name"]])).toEqual([
      ["Ana Adams", "Waiting for approval", "Ana Adams"],
      ["Ben Brown", "Done", "Ben Brown"],
      ["Cy Clark", "Not yet due", ""],
    ]);
    expect(f.rows[0]!["Days you can come"]).toContain("Mon");
    expect(f.rows[0]!["Days you can come"]).toContain("Tue");
    expect(f.rows[2]!["Days you can come"]).toBe("");
  });

  it("Confirm the tab and the search narrow the file as they narrow the table", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ben, "Ben Brown");
    expect((await w.approve(task, w.ben)).ok).toBe(true);
    const names = async (filter: Record<string, unknown>) =>
      (await w.file(task, w.approver, filter)).rows.map((r) => r.Member);
    expect(await names({ tab: "done" })).toEqual(["Ben Brown"]);
    expect(await names({ tab: "waiting-for-approval" })).toEqual(["Ana Adams"]);
    expect(await names({ search: "  CLARK " })).toEqual(["Cy Clark"]);
    expect(await names({ tab: "done", search: "clark" })).toEqual([]);
  });

  it("Confirm an answer a spreadsheet would run as a formula is made harmless in the file", async () => {
    const w = await world();
    const task = await w.formTask();
    await w.send(task, w.ana, '=HYPERLINK("http://x.test")');
    const f = await w.file(task, w.approver);
    expect(f.rows[0]!["Full name"]).not.toMatch(/^=/);
    expect(f.rows[0]!["Full name"]).toContain("HYPERLINK");
  });

  it("Confirm the named approver downloads without 'Download CSVs', and anyone else needs it as well as 'Approve form answers'", async () => {
    const { w, task } = await waiting();
    expect((await w.download(task, w.approver)).ok).toBe(true);

    const forbidden = { ok: false, error: "forbidden" };
    expect(await w.download(task, w.other)).toEqual(forbidden);
    const both = await w.grantedOnly(
      "Dee",
      "Downloader",
      "approve-form-answers",
      "download-csvs",
    );
    expect((await w.download(task, both)).ok).toBe(true);
    const officer = await w.grantedOnly(
      "Otto",
      "Officer",
      "create-tasks",
      "download-csvs",
    );
    for (const who of [officer, w.maker, w.ana]) {
      expect(await w.download(task, who)).toEqual(forbidden);
    }
    // Being named isn't enough once they no longer hold the permission.
    await w.db.delete(w.s.grants).where(eq(w.s.grants.memberId, w.approver.id));
    expect(await w.download(task, w.approver)).toEqual(forbidden);
  });
});

// ---- the switch --------------------------------------------------------------

describe("Reviewing while the form builder is off", () => {
  it("Confirm the page for one submission belongs to the form-builder switch, and the task's table stays with tasks", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    expect(featureForPath("/tasks/sample/members/someone")).toBe(
      "form-builder",
    );
    expect(featureForPath("/tasks/sample/members")).not.toBe("form-builder");
  });

  it("Confirm approving, sending back, reopening and downloading are all not found while the form-builder switch is off", async () => {
    const { w, task } = await waiting();
    await w.send(task, w.ben, "Ben Brown");
    expect((await w.approve(task, w.ben)).ok).toBe(true);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "form-builder"));
    await w.clearSwitches();
    for (const r of [
      await w.approve(task, w.ana),
      await w.sendBack(task, w.ana),
      await w.reopen(task, w.ben),
      await w.download(task, w.approver),
    ]) {
      expect(r).toEqual({ ok: false, error: "not-found" });
    }
    expect((await w.submission(task, w.ana)).state).toBe("submitted");
    expect((await w.submission(task, w.ben)).state).toBe("approved");
  });
});
