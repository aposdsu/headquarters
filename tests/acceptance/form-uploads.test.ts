// Acceptance tests for file upload questions, server side: what can be uploaded,
// who can open it, and when it's deleted. Vitest + PGlite and the fake R2, with
// the clock pinned. The screens and the download route are in
// form-uploads.spec.ts.
//
// The interface these tests build to (written before the code):
//   server/actions/tasks.ts (all behind the "form-builder" switch)
//     a question's kind may be "file"; its answer is { fileId, name }, the name
//     trimmed, sent and stored the same way.
//     startTaskUpload(db, actor, { taskId, contentType, size })
//         -> data { fileId, url }; then the browser PUTs to url and calls
//         confirmUpload. "not-signed-in"; "forbidden" for a member the task isn't
//         for; "not-found" for no such form task or a form with no file question;
//         "closed" once the task has closed or the member's answers are
//         approved; "invalid-input" on `size` or `contentType`.
//     submitForm takes only the sender's own finished, undeleted upload to that
//         task, or the file already in their submission (deleted or not).
//         Anything else is "invalid-input" on the question and changes nothing.
//         After a send, the member's other finished uploads to the task go.
//     discardTaskUpload(db, actor, { fileId }) deletes the member's own upload
//         that isn't in the answers they sent; "closed" when it is; "not-found"
//         for anyone else's, another kind of file or one already deleted.
//     saveForm takes deleteUploads: "after-approval" (the start) |
//         "when-task-closes"; left out, the setting stays.
//     approveSubmission -> data.filesDeleted.
//   server/task-uploads.ts
//     sweepTaskUploads(db) -> { deleted }: every upload left on a closed task or a
//         task that's gone, object and all, one audit entry each from HQ. It runs
//         in the daily work.
//   getTaskFileLink(db, actor, taskId, fileId) opens a file sent with that
//   task's form for its uploader and anyone with "approve-form-answers", and
//   answers not-found for any other; submissions read back with
//   files: { [fileId]: { contentType, size, deletedAt, deleteReason } }.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import Papa from "papaparse";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeR2 } from "./support/fake-r2.ts";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> };
type Id = { id: string };
type Answer = { fileId: string; name: string };
type Task = { taskId: string; ids: Record<string, string> };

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
  (await load("@root/server/storage/client.ts")).resetStorage();
  while (open.length) await open.pop()!.close();
});

// Noon on a Wednesday in the chapter's Pacific time.
const PINNED = "2027-02-10T20:00:00Z";
// The term ends Friday May 14: 11 pm that day, and 6 am the next, chapter time.
const LAST_OPEN_DAY = "2027-05-15T06:00:00Z";
const DAY_AFTER = "2027-05-15T13:00:00Z";
const KB = 1024;
const MB = 1024 * KB;
const NOWHERE = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";
const messages = (r: unknown) => JSON.stringify(r);

const QUESTIONS = [
  { kind: "short", label: "Full name", required: true },
  { kind: "file", label: "Transcript", required: true },
  { kind: "file", label: "Photo ID" },
];

async function world() {
  const clock = await load("@root/server/clock.ts");
  const at = (when: string) => clock.pinClock(new Date(when));
  at(PINNED);
  const fake = createFakeR2({ now: () => clock.now() });
  (await load("@root/server/storage/client.ts")).setStorage(fake.storage);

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
    });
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
  const files = await load("@root/server/actions/files.ts");
  const tasks = await load("@root/server/tasks.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");
  const who = (m: Id) => ({ memberId: m.id });
  const access = (m: Id) => loadAccess(db, m.id);

  const maker = await grantedOnly("Olive", "Officer", "create-tasks");
  const approver = await grantedOnly("Priya", "Raman", "approve-form-answers");
  const ana = await person("Ana", "Adams");
  const ben = await person("Ben", "Brown");
  /** A member the tasks aren't for. */
  const outsider = await person("Cy", "Clark");

  const questionsOf = async (taskId: string) =>
    (await tasks.getTaskForm(db, await access(maker), taskId)).questions as {
      id: string;
      kind: string;
      label: string;
      required: boolean;
    }[];

  /** A task done by a form, for Ana and Ben. */
  const formTask = async (
    over: Record<string, unknown> = {},
    form: {
      sections?: unknown[];
      questions?: unknown[];
      deleteUploads?: string;
    } = {},
  ): Promise<Task> => {
    const made = await actions.createTask(db, who(maker), {
      title: "Spring transcript",
      termId: term.id,
      dueOn: "2027-03-19",
      how: "form",
      approverMemberId: approver.id,
      audience: { memberIds: [ana.id, ben.id] },
      ...over,
    });
    expect(made.ok, messages(made)).toBe(true);
    const taskId = made.data.id as string;
    const saved = await actions.saveForm(db, who(maker), {
      taskId,
      sections: [],
      questions: QUESTIONS,
      ...form,
    });
    expect(saved.ok, messages(saved)).toBe(true);
    const ids = Object.fromEntries(
      (await questionsOf(taskId)).map((q) => [q.label, q.id]),
    );
    return { taskId, ids };
  };

  /** Saves the form again as it stands, keeping every question's id. */
  const resave = async (
    task: Task,
    over: {
      deleteUploads?: string;
      questions?: unknown[];
      removesAnswers?: string[];
    } = {},
  ) => {
    const questions = (await questionsOf(task.taskId)).map(
      ({ id, kind, label, required }) => ({ id, kind, label, required }),
    );
    return actions.saveForm(db, who(maker), {
      taskId: task.taskId,
      sections: [],
      questions,
      ...over,
    });
  };

  const start = (
    m: Id | null,
    task: { taskId: string },
    over: { contentType?: string; size?: number } = {},
  ) =>
    actions.startTaskUpload(db, m && who(m), {
      taskId: task.taskId,
      contentType: "application/pdf",
      size: 412 * KB,
      ...over,
    });

  /** What the browser does: a link, a PUT of the bytes, then the confirmation. */
  const upload = async (
    m: Id,
    task: { taskId: string },
    over: { contentType?: string; size?: number; confirm?: boolean } = {},
  ) => {
    const {
      contentType = "application/pdf",
      size = 412 * KB,
      confirm = true,
    } = over;
    const r = await start(m, task, { contentType, size });
    expect(r.ok, messages(r)).toBe(true);
    const put = await fake.storage.fetch(r.data.url, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: new Uint8Array(size).fill(7),
    });
    expect(put.status).toBe(200);
    if (confirm) {
      const c = await files.confirmUpload(db, who(m), {
        fileId: r.data.fileId,
      });
      expect(c.ok, messages(c)).toBe(true);
    }
    return r.data.fileId as string;
  };
  const answer = (fileId: string, name = "transcript.pdf"): Answer => ({
    fileId,
    name,
  });

  const submit = (
    m: Id,
    task: Task,
    given: Record<string, unknown>,
    name = `Member ${m.id.slice(0, 4)}`,
  ) =>
    actions.submitForm(db, who(m), {
      taskId: task.taskId,
      answers: {
        ...(task.ids["Full name"] ? { [task.ids["Full name"]]: name } : {}),
        ...Object.fromEntries(
          Object.entries(given).map(([label, value]) => [
            task.ids[label]!,
            value,
          ]),
        ),
      },
    });
  const send = async (m: Id, task: Task, given: Record<string, unknown>) => {
    const r = await submit(m, task, given);
    expect(r.ok, messages(r)).toBe(true);
  };

  const decide = (m: Id, task: Task) => ({
    taskId: task.taskId,
    memberId: m.id,
  });
  const approve = async (m: Id, task: Task) => {
    const r = await actions.approveSubmission(
      db,
      who(approver),
      decide(m, task),
    );
    expect(r.ok, messages(r)).toBe(true);
    return r.data as { filesDeleted: number };
  };
  const sendBack = async (m: Id, task: Task) => {
    const r = await actions.sendBackSubmission(db, who(approver), {
      ...decide(m, task),
      note: "Wrong term.",
    });
    expect(r.ok, messages(r)).toBe(true);
  };
  const reopen = async (m: Id, task: Task) => {
    const r = await actions.reopenSubmission(
      db,
      who(approver),
      decide(m, task),
    );
    expect(r.ok, messages(r)).toBe(true);
  };

  const record = async (fileId: string) =>
    (
      await db.select().from(s.storedFiles).where(eq(s.storedFiles.id, fileId))
    )[0] as any;
  const submission = async (m: Id, task: { taskId: string }) =>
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
  const submissions = async () =>
    (await db.select().from(s.taskSubmissions)) as unknown[];
  const audits = async () => (await db.select().from(s.auditLog)) as any[];

  const runQueue = async () => {
    const { processOutbox } = await load("@root/server/jobs/outbox.ts");
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    await processOutbox(db, handlers);
  };
  /**
   * Whether each file is deleted, once the queued work has run. A deleted
   * file keeps its record and loses its object; the two never disagree.
   */
  const deleted = async (...fileIds: string[]) => {
    await runQueue();
    const result: boolean[] = [];
    for (const fileId of fileIds) {
      const row = await record(fileId);
      expect(row, "a stored file's record is never removed").toBeDefined();
      expect(fake.has(row.key), `object of ${fileId}`).toBe(
        row.deletedAt === null,
      );
      result.push(row.deletedAt !== null);
    }
    return result;
  };
  const link = (m: Id | null, task: { taskId: string }, fileId: string) =>
    files.getTaskFileLink(db, m && who(m), task.taskId, fileId);
  const sweep = async () => {
    const { sweepTaskUploads } = await load("@root/server/task-uploads.ts");
    return (await sweepTaskUploads(db)) as { deleted: number };
  };

  return {
    db,
    s,
    at,
    fake,
    insert,
    term,
    clearSwitches,
    person,
    grantedOnly,
    actions,
    files,
    tasks,
    who,
    access,
    maker,
    approver,
    ana,
    ben,
    outsider,
    questionsOf,
    formTask,
    resave,
    start,
    upload,
    answer,
    submit,
    send,
    approve,
    sendBack,
    reopen,
    record,
    submission,
    submissions,
    audits,
    runQueue,
    deleted,
    link,
    sweep,
  };
}

/** A form task with Ana's transcript sent and waiting. */
async function sent(form: { deleteUploads?: string } = {}) {
  const w = await world();
  const task = await w.formTask({}, form);
  const file = await w.upload(w.ana, task);
  await w.send(w.ana, task, { Transcript: w.answer(file) });
  return { w, task, file };
}

// ---- uploading ---------------------------------------------------------------

describe("Uploading to a file question", () => {
  it("Confirm a member's photo and PDF are kept as private task uploads against their submission, and the answer keeps each file's id and name", async () => {
    const w = await world();
    const task = await w.formTask();
    const pdf = await w.upload(w.ana, task);
    const photo = await w.upload(w.ana, task, {
      contentType: "image/webp",
      size: 300 * KB,
    });
    for (const fileId of [pdf, photo]) {
      expect(await w.record(fileId)).toMatchObject({
        kind: "task-upload",
        belongsToType: "task-submission",
        belongsToId: `${task.taskId}:${w.ana.id}`,
        uploadedBy: w.ana.id,
        deletedAt: null,
      });
    }
    await w.send(w.ana, task, {
      Transcript: w.answer(pdf, "  transcript.pdf  "),
      "Photo ID": w.answer(photo, "id.webp"),
    });
    const row = await w.submission(w.ana, task);
    expect(row.answers[task.ids.Transcript!]).toEqual({
      fileId: pdf,
      name: "transcript.pdf",
    });
    expect(row.answers[task.ids["Photo ID"]!]).toEqual({
      fileId: photo,
      name: "id.webp",
    });

    const own = await w.tasks.getOwnSubmission(
      w.db,
      await w.access(w.ana),
      task.taskId,
    );
    const one = await w.tasks.getSubmission(
      w.db,
      await w.access(w.approver),
      task.taskId,
      w.ana.id,
    );
    const [listed] = await w.tasks.listSubmissions(
      w.db,
      await w.access(w.approver),
      task.taskId,
    );
    for (const read of [own, one, listed]) {
      expect(read.files[pdf]).toMatchObject({
        contentType: "application/pdf",
        size: 412 * KB,
        deletedAt: null,
        deleteReason: null,
      });
      expect(read.files[photo]).toMatchObject({
        contentType: "image/webp",
        size: 300 * KB,
        deletedAt: null,
      });
    }
  });

  it("Confirm a PDF over 10 MB, or an image over the cap for a graphic, is refused on its size and nothing is kept", async () => {
    const w = await world();
    const task = await w.formTask();
    for (const [contentType, cap] of [
      ["application/pdf", 10 * MB],
      ["image/webp", 2 * MB],
      ["image/jpeg", 2 * MB],
      ["image/png", 2 * MB],
    ] as const) {
      const over = await w.start(w.ana, task, { contentType, size: cap + 1 });
      expect(over.ok, contentType).toBe(false);
      expect(over.error).toBe("invalid-input");
      expect(over.fieldErrors.size, messages(over)).toBeDefined();
    }
    expect(await w.db.select().from(w.s.storedFiles)).toEqual([]);
    for (const [contentType, cap] of [
      ["application/pdf", 10 * MB],
      ["image/webp", 2 * MB],
    ] as const) {
      const at = await w.start(w.ana, task, { contentType, size: cap });
      expect(at.ok, messages(at)).toBe(true);
    }
  });

  it("Confirm anything but a photo or a PDF is refused on its type", async () => {
    const w = await world();
    const task = await w.formTask();
    for (const contentType of [
      "video/mp4",
      "text/plain",
      "image/svg+xml",
      "application/zip",
    ]) {
      const r = await w.start(w.ana, task, { contentType });
      expect(r.ok, contentType).toBe(false);
      expect(r.error).toBe("invalid-input");
      expect(r.fieldErrors.contentType, messages(r)).toBeDefined();
    }
    expect(await w.db.select().from(w.s.storedFiles)).toEqual([]);
  });

  it("Confirm the general upload way in refuses a task upload, whatever it says it belongs to, and keeps nothing", async () => {
    const w = await world();
    const task = await w.formTask();
    for (const belongsToId of [
      `${task.taskId}:${w.ana.id}`,
      "-".repeat(36),
      w.ana.id,
    ]) {
      const r = await w.files.requestUpload(w.db, w.who(w.ana), {
        kind: "task-upload",
        contentType: "application/pdf",
        size: KB,
        belongsToType: "task-submission",
        belongsToId,
      });
      expect(r.ok, belongsToId).toBe(false);
      expect(r.error).toBe("invalid-input");
    }
    expect(await w.db.select().from(w.s.storedFiles)).toEqual([]);
  });

  it("Confirm nobody signed out or outside the task can upload, and a task with no file question takes none", async () => {
    const w = await world();
    const task = await w.formTask();
    expect((await w.start(null, task)).error).toBe("not-signed-in");
    expect((await w.start(w.outsider, task)).error).toBe("forbidden");
    expect((await w.start(w.ana, { taskId: NOWHERE })).error).toBe("not-found");
    const noFiles = await w.formTask(
      {},
      { questions: [{ kind: "short", label: "Full name" }] },
    );
    expect((await w.start(w.ana, noFiles)).error).toBe("not-found");
    const tick = await w.actions.createTask(w.db, w.who(w.maker), {
      title: "Bring a photo",
      termId: w.term.id,
      dueOn: "2027-03-19",
      audience: { memberIds: [w.ana.id] },
    });
    expect(tick.ok, messages(tick)).toBe(true);
    expect((await w.start(w.ana, { taskId: tick.data.id })).error).toBe(
      "not-found",
    );
    expect(await w.db.select().from(w.s.storedFiles)).toEqual([]);
  });

  it("Confirm uploads are taken on the task's last open day and refused the day after", async () => {
    const w = await world();
    const task = await w.formTask();
    w.at(LAST_OPEN_DAY);
    const last = await w.start(w.ana, task);
    expect(last.ok, messages(last)).toBe(true);
    w.at(DAY_AFTER);
    expect((await w.start(w.ana, task)).error).toBe("closed");
  });

  it("Confirm uploads are refused once the member's answers are approved", async () => {
    const { w, task } = await sent();
    await w.approve(w.ana, task);
    expect((await w.start(w.ana, task)).error).toBe("closed");
    const other = await w.start(w.ben, task);
    expect(other.ok, messages(other)).toBe(true);
  });

  it("Confirm uploading is not found while the form-builder switch is off", async () => {
    const w = await world();
    const task = await w.formTask();
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "form-builder"));
    await w.clearSwitches();
    expect((await w.start(w.ana, task)).error).toBe("not-found");
  });
});

// ---- who can open a file, and what can be sent --------------------------------

describe("Keeping uploaded files private", () => {
  it("Confirm only the member who uploaded a file and the people who approve answers can open it, and everyone else gets not-found", async () => {
    const { w, task, file } = await sent();
    const admin = await w.person("Ada", "Admin");
    await w.insert(w.s.admins, { memberId: admin.id });
    const stand = await w.grantedOnly("Diego", "F", "approve-form-answers");
    for (const reader of [w.ana, w.approver, stand, admin]) {
      const r = await w.link(reader, task, file);
      expect(r.ok, messages(r)).toBe(true);
      expect((await w.fake.storage.fetch(r.data.url)).status).toBe(200);
    }
    const downloader = await w.grantedOnly("Dee", "D", "download-csvs");
    for (const reader of [w.ben, w.outsider, w.maker, downloader]) {
      expect((await w.link(reader, task, file)).error).toBe("not-found");
    }
    expect((await w.link(null, task, file)).error).toBe("not-signed-in");
    const other = await w.formTask({ title: "Waiver" });
    expect((await w.link(w.approver, other, file)).error).toBe("not-found");
  });

  it("Confirm a file answer naming someone else's upload, an unfinished one, another task's, another kind of file or one already deleted is refused on the question and changes nothing", async () => {
    const w = await world();
    const task = await w.formTask();
    const other = await w.formTask({ title: "Waiver" });
    const good = await w.upload(w.ana, task);
    const bens = await w.upload(w.ben, task);
    const unfinished = await w.upload(w.ana, task, { confirm: false });
    const elsewhere = await w.upload(w.ana, other);
    const gone = await w.upload(w.ana, task);
    const removed = await w.actions.discardTaskUpload(w.db, w.who(w.ana), {
      fileId: gone,
    });
    expect(removed.ok, messages(removed)).toBe(true);
    const own = await w.files.requestUpload(w.db, w.who(w.ana), {
      kind: "profile-photo",
      contentType: "image/png",
      size: KB,
      belongsToType: "member",
      belongsToId: w.ana.id,
    });
    expect(own.ok, messages(own)).toBe(true);
    await w.fake.storage.fetch(own.data.url, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: new Uint8Array(KB),
    });
    expect(
      (
        await w.files.confirmUpload(w.db, w.who(w.ana), {
          fileId: own.data.fileId,
        })
      ).ok,
    ).toBe(true);

    const bad: [string, string][] = [
      ["someone else's", bens],
      ["unfinished", unfinished],
      ["another task's", elsewhere],
      ["another kind", own.data.fileId],
      ["already deleted", gone],
      ["no such file", randomUUID()],
    ];
    for (const label of ["Transcript", "Photo ID"]) {
      for (const [why, fileId] of bad) {
        const r = await w.submit(w.ana, task, {
          Transcript: w.answer(good),
          [label]: w.answer(fileId),
        });
        expect(r.ok, `${why} as ${label}`).toBe(false);
        expect(r.error).toBe("invalid-input");
        expect(r.fieldErrors[task.ids[label]!], messages(r)).toBeDefined();
      }
    }
    expect(await w.submissions()).toEqual([]);
    expect(await w.deleted(good, bens, unfinished, elsewhere)).toEqual([
      false,
      false,
      false,
      false,
    ]);

    // With answers already sent, a refused send leaves them and their files.
    await w.send(w.ana, task, { Transcript: w.answer(good) });
    const before = await w.submission(w.ana, task);
    const refused = await w.submit(w.ana, task, {
      Transcript: w.answer(bens),
    });
    expect(refused.error).toBe("invalid-input");
    expect(await w.submission(w.ana, task)).toEqual(before);
    expect(await w.deleted(good, bens)).toEqual([false, false]);
  });

  it("Confirm a required file question left empty asks for an answer, and an optional one can be left out", async () => {
    const w = await world();
    const task = await w.formTask();
    const r = await w.submit(w.ana, task, {});
    expect(r.ok).toBe(false);
    expect(r.fieldErrors[task.ids.Transcript!]).toEqual([
      "Answer this question.",
    ]);
    expect(r.fieldErrors[task.ids["Photo ID"]!]).toBeUndefined();
    await w.send(w.ana, task, {
      Transcript: w.answer(await w.upload(w.ana, task)),
    });
  });

  it("Confirm the downloaded submissions give each file answer by its name", async () => {
    const { w, task } = await sent();
    const r = await w.actions.downloadSubmissions(w.db, w.who(w.approver), {
      taskId: task.taskId,
    });
    expect(r.ok, messages(r)).toBe(true);
    const rows = Papa.parse<Record<string, string>>(
      (r.data.csv as string).replace(/^\uFEFF/, ""),
      { header: true, skipEmptyLines: true },
    ).data;
    expect(rows.find((x) => x.Member === "Ana Adams")?.Transcript).toBe(
      "transcript.pdf",
    );
  });
});

// ---- deleted after approval ---------------------------------------------------

describe("Deleting files after approval", () => {
  it("Confirm approving deletes that member's files by default, and leaves another member's and the member's files on another task", async () => {
    const w = await world();
    const task = await w.formTask();
    const other = await w.formTask({ title: "Waiver" });
    const mine = await w.upload(w.ana, task);
    const id = await w.upload(w.ana, task);
    const bens = await w.upload(w.ben, task);
    const elsewhere = await w.upload(w.ana, other);
    await w.send(w.ana, task, {
      Transcript: w.answer(mine),
      "Photo ID": w.answer(id),
    });
    await w.send(w.ben, task, { Transcript: w.answer(bens) });
    await w.send(w.ana, other, { Transcript: w.answer(elsewhere) });
    const before = (await w.audits()).length;

    expect((await w.approve(w.ana, task)).filesDeleted).toBe(2);
    expect((await w.audits()).length).toBe(before + 1);
    expect(await w.deleted(mine, id, bens, elsewhere)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect((await w.link(w.approver, task, mine)).error).toBe("not-found");
    expect((await w.link(w.ana, task, mine)).error).toBe("not-found");
  });

  it("Confirm approving deletes nothing when the task's files are deleted as it closes, and saving the form again keeps that setting", async () => {
    const { w, task, file } = await sent({
      deleteUploads: "when-task-closes",
    });
    expect((await w.resave(task)).ok).toBe(true);
    expect((await w.approve(w.ana, task)).filesDeleted).toBe(0);
    expect(await w.deleted(file)).toEqual([false]);
    expect((await w.link(w.approver, task, file)).ok).toBe(true);
  });

  it("Confirm the setting can be changed back to deleting after approval, and only the two settings are taken", async () => {
    const { w, task, file } = await sent({
      deleteUploads: "when-task-closes",
    });
    const bad = await w.resave(task, { deleteUploads: "never" });
    expect(bad.error).toBe("invalid-input");
    expect((await w.resave(task, { deleteUploads: "after-approval" })).ok).toBe(
      true,
    );
    expect(await w.deleted(file)).toEqual([false]);
    expect((await w.approve(w.ana, task)).filesDeleted).toBe(1);
    expect(await w.deleted(file)).toEqual([true]);
  });

  it("Confirm after a file is deleted the record still shows who sent it, who approved it, when, and the file's name", async () => {
    const { w, task, file } = await sent();
    await w.approve(w.ana, task);
    await w.runQueue();
    const one = await w.tasks.getSubmission(
      w.db,
      await w.access(w.approver),
      task.taskId,
      w.ana.id,
    );
    expect(one).toMatchObject({
      memberId: w.ana.id,
      name: "Ana Adams",
      state: "approved",
      decidedBy: "Priya Raman",
    });
    expect(new Date(one.submittedAt).toISOString()).toBe(
      new Date(PINNED).toISOString(),
    );
    expect(new Date(one.decidedAt).toISOString()).toBe(
      new Date(PINNED).toISOString(),
    );
    expect(one.answers[task.ids.Transcript!]).toEqual({
      fileId: file,
      name: "transcript.pdf",
    });
    expect(one.files[file]).toMatchObject({
      contentType: "application/pdf",
      size: 412 * KB,
    });
    expect(one.files[file].deletedAt).not.toBeNull();
    expect(one.files[file].deleteReason).toBeTruthy();
    const own = await w.tasks.getOwnSubmission(
      w.db,
      await w.access(w.ana),
      task.taskId,
    );
    expect(own.answers[task.ids.Transcript!].name).toBe("transcript.pdf");
    expect(own.files[file].deletedAt).not.toBeNull();
  });

  it("Confirm changing the setting after files were deleted brings none back", async () => {
    const { w, task, file } = await sent();
    await w.approve(w.ana, task);
    await w.runQueue();
    const before = await w.record(file);
    const r = await w.resave(task, { deleteUploads: "when-task-closes" });
    expect(r.ok, messages(r)).toBe(true);
    expect(await w.deleted(file)).toEqual([true]);
    expect((await w.record(file)).deletedAt).toEqual(before.deletedAt);
    expect((await w.link(w.approver, task, file)).error).toBe("not-found");
  });

  it("Confirm reopening an approval leaves the deleted files deleted, and the member can send again with the file's name still on their answer", async () => {
    const { w, task, file } = await sent();
    await w.approve(w.ana, task);
    await w.runQueue();
    await w.reopen(w.ana, task);
    expect(await w.deleted(file)).toEqual([true]);
    expect((await w.link(w.approver, task, file)).error).toBe("not-found");

    await w.send(w.ana, task, { Transcript: w.answer(file) });
    const row = await w.submission(w.ana, task);
    expect(row.state).toBe("submitted");
    expect(row.answers[task.ids.Transcript!]).toEqual({
      fileId: file,
      name: "transcript.pdf",
    });
    expect(await w.deleted(file)).toEqual([true]);
  });
});

// ---- replaced, removed and no longer asked for --------------------------------

describe("Deleting files a member's answers no longer use", () => {
  it("Confirm sending back deletes nothing, and sending a replacement deletes the old file only", async () => {
    const w = await world();
    const task = await w.formTask();
    const other = await w.formTask({ title: "Waiver" });
    const old = await w.upload(w.ana, task);
    const bens = await w.upload(w.ben, task);
    const elsewhere = await w.upload(w.ana, other);
    await w.send(w.ana, task, { Transcript: w.answer(old) });
    await w.send(w.ben, task, { Transcript: w.answer(bens) });
    await w.send(w.ana, other, { Transcript: w.answer(elsewhere) });
    await w.sendBack(w.ana, task);
    expect(await w.deleted(old)).toEqual([false]);

    const next = await w.upload(w.ana, task);
    expect(await w.deleted(old, next)).toEqual([false, false]);
    await w.send(w.ana, task, { Transcript: w.answer(next, "new.pdf") });
    expect(await w.deleted(old, next, bens, elsewhere)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("Confirm removing a file from an answer deletes it and keeps the other", async () => {
    const w = await world();
    const task = await w.formTask();
    const transcript = await w.upload(w.ana, task);
    const id = await w.upload(w.ana, task);
    await w.send(w.ana, task, {
      Transcript: w.answer(transcript),
      "Photo ID": w.answer(id),
    });
    await w.send(w.ana, task, { Transcript: w.answer(transcript) });
    expect(await w.deleted(transcript, id)).toEqual([false, true]);
  });

  it("Confirm a finished upload the member swapped out before sending is deleted when they send", async () => {
    const w = await world();
    const task = await w.formTask();
    const first = await w.upload(w.ana, task);
    const second = await w.upload(w.ana, task);
    await w.send(w.ana, task, { Transcript: w.answer(second) });
    expect(await w.deleted(first, second)).toEqual([true, false]);
  });

  it("Confirm a file in a section the member's new answers skip is deleted", async () => {
    const w = await world();
    const [a, b] = [randomUUID(), randomUUID()];
    const task = await w.formTask(
      {},
      {
        sections: [
          { id: a, title: "About you", nextSectionId: b },
          { id: b, title: "Tax forms", nextSectionId: null },
        ],
        questions: [
          {
            sectionId: a,
            kind: "choice",
            label: "Skip the tax forms",
            required: true,
            options: [{ label: "Yes", goTo: "submit" }, { label: "No" }],
          },
          { sectionId: b, kind: "file", label: "Tax form" },
        ],
      },
    );
    const file = await w.upload(w.ana, task);
    await w.send(w.ana, task, {
      "Skip the tax forms": "No",
      "Tax form": w.answer(file),
    });
    expect(await w.deleted(file)).toEqual([false]);
    await w.send(w.ana, task, {
      "Skip the tax forms": "Yes",
      "Tax form": w.answer(file),
    });
    expect(await w.deleted(file)).toEqual([true]);
    const row = await w.submission(w.ana, task);
    expect(row.answers[task.ids["Tax form"]!]).toBeUndefined();
  });

  it("Confirm taking a file question off the form, or giving it another kind, deletes its files and no others", async () => {
    for (const change of ["removed", "another kind"] as const) {
      const w = await world();
      const task = await w.formTask();
      const other = await w.formTask({ title: "Waiver" });
      const transcript = await w.upload(w.ana, task);
      const id = await w.upload(w.ana, task);
      const elsewhere = await w.upload(w.ana, other);
      await w.send(w.ana, task, {
        Transcript: w.answer(transcript),
        "Photo ID": w.answer(id),
      });
      await w.send(w.ana, other, { Transcript: w.answer(elsewhere) });
      const kept = (await w.questionsOf(task.taskId))
        .filter((q) => change !== "removed" || q.label !== "Photo ID")
        .map(({ id: qid, kind, label, required }) => ({
          id: qid,
          kind: label === "Photo ID" ? "short" : kind,
          label,
          required,
        }));
      const r = await w.resave(task, {
        questions: kept,
        removesAnswers: [task.ids["Photo ID"]!],
      });
      expect(r.ok, messages(r)).toBe(true);
      expect(await w.deleted(transcript, id, elsewhere), change).toEqual([
        false,
        true,
        false,
      ]);
      const row = await w.submission(w.ana, task);
      expect(row.answers[task.ids["Photo ID"]!]).toBeUndefined();
    }
  });

  it("Confirm describing a file question's removal counts only the files HQ still has, and saving without saying answers go keeps every file", async () => {
    const w = await world();
    const task = await w.formTask();
    const anas = await w.upload(w.ana, task);
    const anasId = await w.upload(w.ana, task);
    const bens = await w.upload(w.ben, task);
    await w.send(w.ana, task, {
      Transcript: w.answer(anas),
      "Photo ID": w.answer(anasId),
    });
    await w.send(w.ben, task, { Transcript: w.answer(bens) });
    // Approving deletes Ana's two files. Her answers to both are still there.
    await w.approve(w.ana, task);
    expect(await w.deleted(anas, anasId, bens)).toEqual([true, true, false]);
    const questions = (await w.questionsOf(task.taskId))
      .filter((q) => q.label === "Full name")
      .map(({ id, kind, label, required }) => ({ id, kind, label, required }));

    const described = await w.actions.describeFormChange(w.db, w.who(w.maker), {
      taskId: task.taskId,
      sections: [],
      questions,
    });
    expect(described.ok, messages(described)).toBe(true);
    expect(described.data).toEqual({
      removed: [
        {
          id: task.ids["Transcript"],
          label: "Transcript",
          change: "removed",
          answers: 2,
          files: 1,
        },
        {
          id: task.ids["Photo ID"],
          label: "Photo ID",
          change: "removed",
          answers: 1,
          files: 0,
        },
      ],
    });

    const r = await w.resave(task, { questions });
    expect(r.ok, messages(r)).toBe(false);
    expect(Object.keys(r.fieldErrors)).toEqual(["removesAnswers"]);
    expect(await w.deleted(bens)).toEqual([false]);
    expect(await w.questionsOf(task.taskId)).toHaveLength(3);
  });

  it("Confirm deleting a task deletes its uploads and leaves another task's", async () => {
    const w = await world();
    const task = await w.formTask();
    const other = await w.formTask({ title: "Waiver" });
    const mine = await w.upload(w.ana, task);
    const bens = await w.upload(w.ben, task);
    const elsewhere = await w.upload(w.ana, other);
    await w.send(w.ana, task, { Transcript: w.answer(mine) });
    const r = await w.actions.deleteTask(w.db, w.who(w.maker), {
      id: task.taskId,
    });
    expect(r.ok, messages(r)).toBe(true);
    expect(await w.deleted(mine, bens, elsewhere)).toEqual([true, true, false]);
  });
});

// ---- taking an upload back before sending ---------------------------------------

describe("Discarding an upload", () => {
  const discard = (
    w: Awaited<ReturnType<typeof world>>,
    m: Id,
    fileId: string,
  ) => w.actions.discardTaskUpload(w.db, w.who(m), { fileId });

  it("Confirm a member discards their own upload that isn't in the answers they sent, and nothing else goes", async () => {
    const { w, task, file } = await sent();
    const spare = await w.upload(w.ana, task);
    const bens = await w.upload(w.ben, task);
    const r = await discard(w, w.ana, spare);
    expect(r.ok, messages(r)).toBe(true);
    expect(await w.deleted(spare, file, bens)).toEqual([true, false, false]);
    // Before anything has been sent, too.
    const own = await discard(w, w.ben, bens);
    expect(own.ok, messages(own)).toBe(true);
    expect(await w.deleted(bens)).toEqual([true]);
  });

  it("Confirm discarding a file that is in the sent answers is refused as closed and deletes nothing", async () => {
    const { w, task, file } = await sent();
    const before = await w.submission(w.ana, task);
    expect((await discard(w, w.ana, file)).error).toBe("closed");
    expect(await w.deleted(file)).toEqual([false]);
    expect(await w.submission(w.ana, task)).toEqual(before);
  });

  it("Confirm discarding someone else's upload, another kind of file or one already deleted is not found", async () => {
    const w = await world();
    const task = await w.formTask();
    const bens = await w.upload(w.ben, task);
    expect((await discard(w, w.ana, bens)).error).toBe("not-found");

    const photo = await w.files.requestUpload(w.db, w.who(w.ana), {
      kind: "profile-photo",
      contentType: "image/png",
      size: KB,
      belongsToType: "member",
      belongsToId: w.ana.id,
    });
    expect(photo.ok, messages(photo)).toBe(true);
    expect((await discard(w, w.ana, photo.data.fileId)).error).toBe(
      "not-found",
    );
    expect((await w.record(photo.data.fileId)).deletedAt).toBeNull();

    const gone = await w.upload(w.ana, task);
    const first = await discard(w, w.ana, gone);
    expect(first.ok, messages(first)).toBe(true);
    expect((await discard(w, w.ana, gone)).error).toBe("not-found");
    expect((await discard(w, w.ana, NOWHERE)).error).toBe("not-found");
    expect(await w.deleted(bens)).toEqual([false]);
  });
});

// ---- the daily sweep ----------------------------------------------------------

/**
 * One task under each setting, each with a file waiting and one more upload;
 * under "after approval" Ben has sent nothing, so his file is still there.
 */
async function toSweep() {
  const w = await world();
  const early = await w.formTask();
  const late = await w.formTask(
    { title: "Waiver" },
    { deleteUploads: "when-task-closes" },
  );
  const waiting = await w.upload(w.ana, early);
  const neverSent = await w.upload(w.ben, early);
  const approved = await w.upload(w.ana, late);
  const unfinished = await w.upload(w.ben, late, { confirm: false });
  await w.send(w.ana, early, { Transcript: w.answer(waiting) });
  await w.send(w.ana, late, { Transcript: w.answer(approved) });
  await w.approve(w.ana, late);
  await w.runQueue();
  const all = [waiting, neverSent, approved, unfinished];
  /** Whether each object is still in R2, with no queued work run. */
  const objects = async (ids: string[]) =>
    Promise.all(ids.map(async (id) => w.fake.has((await w.record(id)).key)));
  return { w, early, late, all, objects, approved };
}

describe("The daily sweep of closed tasks' uploads", () => {
  it("Confirm the sweep deletes nothing on a task's last open day", async () => {
    const { w, all, objects } = await toSweep();
    w.at(LAST_OPEN_DAY);
    const before = (await w.audits()).length;
    expect(await w.sweep()).toEqual({ deleted: 0 });
    expect(await objects(all)).toEqual([true, true, true, true]);
    expect((await w.audits()).length).toBe(before);
    expect(await w.deleted(...all)).toEqual([false, false, false, false]);
  });

  it("Confirm the day after a task closes the sweep deletes every file left, under either setting, with one audit entry each from HQ", async () => {
    const { w, early, late, all, objects, approved } = await toSweep();
    w.at(DAY_AFTER);
    const before = await w.audits();
    const rows = [
      await w.submission(w.ana, early),
      await w.submission(w.ana, late),
    ];
    expect(await w.sweep()).toEqual({ deleted: 4 });
    // Gone at once: the sweep doesn't wait for queued work.
    expect(await objects(all)).toEqual([false, false, false, false]);
    expect(await w.deleted(...all)).toEqual([true, true, true, true]);

    const known = new Set(before.map((a) => a.id));
    const added = (await w.audits()).filter((a) => !known.has(a.id));
    expect(added.map((a) => a.actorKind)).toEqual(["hq", "hq", "hq", "hq"]);

    // Who sent what, who approved it, when, and the file's name all stay.
    expect([
      await w.submission(w.ana, early),
      await w.submission(w.ana, late),
    ]).toEqual(rows);
    expect(rows[1]).toMatchObject({
      state: "approved",
      decidedByMemberId: w.approver.id,
    });
    expect(rows[1].answers[late.ids.Transcript!]).toEqual({
      fileId: approved,
      name: "transcript.pdf",
    });
  });

  it("Confirm running the sweep again deletes nothing more and writes no more entries", async () => {
    const { w, all } = await toSweep();
    w.at(DAY_AFTER);
    expect((await w.sweep()).deleted).toBe(4);
    const records = await Promise.all(all.map((id) => w.record(id)));
    const audits = (await w.audits()).length;
    expect(await w.sweep()).toEqual({ deleted: 0 });
    expect((await w.audits()).length).toBe(audits);
    expect(await Promise.all(all.map((id) => w.record(id)))).toEqual(records);
  });

  it("Confirm the sweep leaves files on a task that's still open because it's due after the term ends", async () => {
    const w = await world();
    const closed = await w.formTask();
    const later = await w.formTask({ title: "Waiver", dueOn: "2027-05-30" });
    const gone = await w.upload(w.ana, closed);
    const kept = await w.upload(w.ana, later);
    w.at(DAY_AFTER);
    expect(await w.sweep()).toEqual({ deleted: 1 });
    expect(await w.deleted(gone, kept)).toEqual([true, false]);
    // The day after its own due date, that one goes too.
    w.at("2027-05-31T13:00:00Z");
    expect(await w.sweep()).toEqual({ deleted: 1 });
    expect(await w.deleted(kept)).toEqual([true]);
  });

  it("Confirm the sweep deletes uploads left behind by a task that's gone", async () => {
    const w = await world();
    const task = await w.formTask();
    const other = await w.formTask({ title: "Waiver" });
    const orphan = await w.upload(w.ana, task);
    const kept = await w.upload(w.ana, other);
    await w.db.delete(w.s.tasks).where(eq(w.s.tasks.id, task.taskId));
    expect(await w.sweep()).toEqual({ deleted: 1 });
    expect(await w.deleted(orphan, kept)).toEqual([true, false]);
  });

  /** An upload record whose owner isn't a task's and a member's id. */
  const oddUpload = async (w: Awaited<ReturnType<typeof world>>, m: Id) =>
    w.insert(w.s.storedFiles, {
      key: "task-upload/odd",
      bucket: "hq-test-private",
      kind: "task-upload",
      size: KB,
      contentType: "application/pdf",
      uploadedBy: m.id,
      belongsToType: "task-submission",
      belongsToId: "-".repeat(36),
      confirmedAt: new Date(PINNED),
    });

  it("Confirm an upload record with a malformed owner doesn't stop the sweep deleting a closed task's files", async () => {
    const w = await world();
    const closed = await w.formTask();
    const later = await w.formTask({ title: "Waiver", dueOn: "2027-05-30" });
    const gone = await w.upload(w.ana, closed);
    const kept = await w.upload(w.ana, later);
    await oddUpload(w, w.ana);
    w.at(DAY_AFTER);
    await w.sweep();
    expect(await w.deleted(gone, kept)).toEqual([true, false]);
  });

  it("Confirm the list of stored files still answers when an upload record has a malformed owner", async () => {
    const w = await world();
    const odd = await oddUpload(w, w.ana);
    const { listStoredFiles } = await load("@root/server/storage/listing.ts");
    const { files } = await listStoredFiles(w.db);
    expect(files.map((f: Id) => f.id)).toContain(odd.id);
  });

  it("Confirm the daily work deletes a closed task's files", async () => {
    const { w, all, objects } = await toSweep();
    w.at(DAY_AFTER);
    const { dailyTasks } = await load("@root/server/jobs/handlers.ts");
    for (const task of dailyTasks) {
      // Other daily work may need services this test doesn't set up.
      await task({ db: w.db, qstash: null }).catch(() => {});
    }
    expect(await objects(all)).toEqual([false, false, false, false]);
  });
});
