import { randomUUID } from "node:crypto";
import type {
  Browser,
  BrowserContext,
  Locator,
  Page,
  TestInfo,
} from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { r2URL } from "../support/ports";
import { test, expect } from "../support/test";
import { THIS_TERM, makeMember, tag } from "./roster-helpers";
import { seedFile } from "./stored-files-helpers";
import {
  byId,
  makeFormTask,
  makeOfficer,
  newAudience,
  readQuestions,
  readSubmissions,
  sendAnswers,
  type Question,
} from "./task-forms-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import { onePagePdf } from "./test-files";
import { LAST_TERM } from "./roster-helpers";

// File upload questions, screens and the download route: building one in the
// form editor with the setting for when files are deleted, uploading from the
// member's form, opening the file, and what's left after approval. What is
// refused and deleted, and when, is in form-uploads.test.ts.

needsDatabase();

const main = (page: Page) => page.getByRole("main");
const DELETED = /Deleted \w{3} \d{1,2}, after approval/;

const QUESTIONS: Question[] = [
  { kind: "short", label: "Full name", required: true },
  { kind: "file", label: "Transcript", required: true },
];

/**
 * A question's row in the answers box. Names, file names and task titles can
 * show more than once on a page (a phone repeats some in its header), so what's
 * said about one is looked for in its own row.
 */
const answerRow = (page: Page, text: string) =>
  main(page).getByRole("listitem").filter({ hasText: text });

/** The uploads recorded for one member's submission. */
async function uploads(taskId: string, memberId: string) {
  const { rows } = await getDb().$client.query(
    `select id, content_type as "contentType", size, deleted_at as "deletedAt"
       from stored_files
      where belongs_to_type = 'task-submission' and belongs_to_id = $1
      order by created_at`,
    [`${taskId}:${memberId}`],
  );
  return rows as {
    id: string;
    contentType: string;
    size: number;
    deletedAt: Date | null;
  }[];
}

/** Takes away a task's upload records, which every Stored files test can see. */
async function tidyUploads(taskId: string) {
  await getDb().$client.query(
    "delete from stored_files where belongs_to_type = 'task-submission' and belongs_to_id like $1",
    [`${taskId}:%`],
  );
}

async function deleteSetting(taskId: string) {
  const { rows } = await getDb().$client.query(
    "select delete_uploads as setting from tasks where id = $1",
    [taskId],
  );
  return (rows[0] as { setting: string }).setting;
}

async function asPerson(
  browser: Browser,
  testInfo: TestInfo,
  email: string,
  path: string,
) {
  const context = await browser.newContext(testInfo.project.use);
  const page = await context.newPage();
  await signIn(context, email);
  await page.goto(path);
  return { context, page };
}

/** A form task with a member's transcript already uploaded and sent. */
async function sentTranscript(
  deleteUploads?: "after-approval" | "when-task-closes",
) {
  const a = await newAudience("Upload");
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: QUESTIONS,
    title: `Transcript ${a.t}`,
  });
  if (deleteUploads) {
    const { saveForm } = await import("../../server/actions/tasks.ts");
    const saved = await (saveForm as (...args: unknown[]) => Promise<unknown>)(
      getDb(),
      { memberId: officer.id },
      {
        taskId: task.id,
        sections: [],
        questions: task.questions.map(({ id, kind, label, required }) => ({
          id,
          kind,
          label,
          required,
        })),
        deleteUploads,
      },
    );
    expect(saved).toMatchObject({ ok: true });
  }
  const file = await seedFile(a.t, "task-upload", {
    belongsToType: "task-submission",
    belongsToId: `${task.id}:${a.member.id}`,
    uploadedBy: a.member.id,
    contentType: "application/pdf",
    size: 412 * 1024,
  });
  const name = `transcript-${a.t}.pdf`;
  await sendAnswers(task.id, a.member, {
    ...byId(task.questions, { "Full name": "Fran" }),
    [task.questions.find((q) => q.label === "Transcript")!.id]: {
      fileId: file.id,
      name,
    },
  });
  return {
    a,
    officer,
    task,
    fileId: file.id,
    name,
    memberName: `Fran ${a.member.lastName}`,
    submissionPath: `/tasks/${task.id}/members/${a.member.id}`,
    filePath: `/tasks/${task.id}/files/${file.id}`,
  };
}

test("Confirm an officer adds a File upload question and chooses when uploaded files are deleted", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: [{ kind: "short", label: "Full name" }],
  });
  await signIn(context, officer.email);
  await page.goto(`/tasks/${task.id}/form`);
  const setting = page.getByRole("radiogroup", {
    name: "When uploaded files are deleted",
  });
  await expect(
    page.getByRole("button", { name: "Add question" }),
  ).toBeVisible();
  await expect(setting).toHaveCount(0);

  await click(page.getByRole("button", { name: "Add question" }));
  await page
    .getByRole("textbox", { name: "Question", exact: true })
    .fill("Transcript");
  await page
    .getByRole("combobox", { name: "Type", exact: true })
    .selectOption({ label: "File upload" });
  await expect(
    main(page).getByText(
      "Members can upload one image or PDF up to 10 MB. Only they and the people who approve this task can see it.",
    ),
  ).toBeVisible();
  const after = setting.getByRole("radio", { name: /After they.re approved/ });
  const closes = setting.getByRole("radio", { name: /When the task closes/ });
  await expect(after).toBeChecked();
  await expect(
    main(page).getByText("The record of who sent what, and when, stays."),
  ).toBeVisible();
  await click(closes);
  await expect(
    main(page).getByText(/Files already deleted don.t come back\./),
  ).toBeVisible();
  await shot(page, testInfo, "file question and deletion setting");
  await click(page.getByRole("button", { name: "Save form" }));

  await expect.poll(() => deleteSetting(task.id)).toBe("when-task-closes");
  expect((await readQuestions(task.id)).map((q) => q.kind)).toEqual([
    "short",
    "file",
  ]);
  await page.goto(`/tasks/${task.id}/form`);
  await expect(closes).toBeChecked();
});

test("Confirm a member uploads a transcript photo, which is made small before it's sent, and sends the form with it", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience("Photo");
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: QUESTIONS,
  });
  try {
    await signIn(context, a.member.email);
    await page.goto(`/tasks/${task.id}/answer`);
    await page.getByLabel("Full name").fill("Fran");
    // The hint says who can see the file.
    await expect(
      main(page)
        .getByText(/(see.*approve)|(approve.*see)/i)
        .first(),
    ).toBeVisible();
    if (testInfo.project.name.startsWith("phone")) {
      await expect(
        page.getByRole("button", { name: "Take a photo" }),
      ).toBeVisible();
    }
    const big = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 4000;
      canvas.height = 3000;
      const ctx = canvas.getContext("2d")!;
      const g = ctx.createLinearGradient(0, 0, 4000, 3000);
      g.addColorStop(0, "#ffe680");
      g.addColorStop(1, "#80e6ff");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 4000, 3000);
      return canvas.toDataURL("image/jpeg", 0.95).split(",")[1]!;
    });
    const chooser = page.waitForEvent("filechooser");
    await click(
      page
        .getByRole("button", { name: /^choose (a )?files?$/i })
        .filter({ visible: true }),
    );
    await (
      await chooser
    ).setFiles({
      name: "transcript.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from(big, "base64"),
    });
    await expect(
      page.getByRole("button", { name: /^Remove transcript/i }),
    ).toBeVisible();
    await shot(page, testInfo, "transcript uploaded");
    await click(page.getByRole("button", { name: "Send answers" }));
    await expect(main(page).getByText("Waiting for approval")).toBeVisible();
    await expect(answerRow(page, "Transcript")).toContainText(
      /transcript\.\w+/i,
    );

    const [sent] = await readSubmissions(task.id);
    const fileQuestion = task.questions.find((q) => q.label === "Transcript")!;
    const answer = (
      sent!.answers as Record<string, { fileId: string; name: string }>
    )[fileQuestion.id]!;
    const [upload] = await uploads(task.id, a.member.id);
    expect(upload!.id).toBe(answer.fileId);
    expect(upload!.size).toBeLessThanOrEqual(2 * 1024 * 1024);

    // What was stored is the small picture, not the camera's.
    const stored = await context.request.get(
      `/tasks/${task.id}/files/${answer.fileId}`,
    );
    expect(stored.status()).toBe(200);
    const longest = await page.evaluate(
      async ({ data, type }) => {
        // Loaded as a picture: the page's content security policy lets it
        // show a data: image but not fetch one.
        const image = new Image();
        image.src = `data:${type};base64,${data}`;
        await image.decode();
        return Math.max(image.naturalWidth, image.naturalHeight);
      },
      {
        data: (await stored.body()).toString("base64"),
        type: upload!.contentType,
      },
    );
    expect(longest).toBeLessThanOrEqual(2048);
  } finally {
    await tidyUploads(task.id);
  }
});

const pdf = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: onePagePdf(),
});

/** A member on the answer page of a task with a required file question. */
async function answering(context: BrowserContext, page: Page) {
  const a = await newAudience("Keys");
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: QUESTIONS,
  });
  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}/answer`);
  await page.getByLabel("Full name").fill("Fran");
  const question = page.getByRole("group", { name: "Transcript", exact: true });
  return { task, question };
}

/** Chooses a file in whatever picker pressing this opens. */
async function choose(page: Page, press: () => Promise<unknown>, name: string) {
  const chooser = page.waitForEvent("filechooser");
  await press();
  await (await chooser).setFiles(pdf(name));
}

test("Confirm a file question keeps the keyboard focus on a button in sight: on Tab, when its answer is missing, and after a file is chosen or removed", async ({
  context,
  page,
}, testInfo) => {
  const { task, question } = await answering(context, page);
  const phone = testInfo.project.name.startsWith("phone");
  // The first button on screen: the camera on a phone, the drop area's link elsewhere.
  const first = question.getByRole("button", {
    name: phone ? "Take a photo" : "choose a file",
    exact: true,
  });
  const focused = question.locator("button:focus");
  try {
    await page.getByLabel("Full name").focus();
    await page.keyboard.press("Tab");
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport();
    await expect(page.locator('input[type="file"]:focus')).toHaveCount(0);

    await click(page.getByRole("button", { name: "Send answers" }));
    await expect(question.getByText("Answer this question.")).toBeVisible();
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport();
    await shot(page, testInfo, "file question missing");

    await choose(page, () => page.keyboard.press("Enter"), "first.pdf");
    const remove = question.getByRole("button", {
      name: "Remove first.pdf",
      exact: true,
    });
    await expect(
      question.getByRole("button", { name: "Replace first.pdf", exact: true }),
    ).toBeVisible();
    await expect(focused).toBeVisible();

    await remove.focus();
    await page.keyboard.press("Enter");
    await expect(remove).toHaveCount(0);
    await expect(first).toBeVisible();
    await expect(focused).toBeVisible();
  } finally {
    await tidyUploads(task.id);
  }
});

test("Confirm a replacement that fails to upload shows as failed beside the file chosen before it, which is what gets sent", async ({
  context,
  page,
}, testInfo) => {
  const { task, question } = await answering(context, page);
  try {
    const pick = question
      .getByRole("button", { name: /^choose (a )?file$/i })
      .filter({ visible: true });
    await choose(page, () => click(pick), "first.pdf");
    const replace = question.getByRole("button", {
      name: "Replace first.pdf",
      exact: true,
    });
    await expect(replace).toBeVisible();

    // The connection to file storage drops.
    await page.route(`${r2URL}/**`, (route) =>
      route.request().method() === "PUT" ? route.abort() : route.continue(),
    );
    await choose(page, () => click(replace), "second.pdf");
    await expect(question.getByText("Couldn't upload.")).toBeVisible();
    await expect(question.getByText("second.pdf")).toBeVisible();
    await expect(question.getByText("first.pdf")).toBeVisible();
    await expect(replace).toBeVisible();
    await shot(page, testInfo, "replacement failed");

    await click(page.getByRole("button", { name: "Send answers" }));
    await expect(main(page).getByText("Waiting for approval")).toBeVisible();
    await expect(answerRow(page, "Transcript")).toContainText("first.pdf");
    await expect(answerRow(page, "Transcript")).not.toContainText("second.pdf");
  } finally {
    await tidyUploads(task.id);
  }
});

test("Confirm a form's kept draft has a file removed or replaced as the member left it after a reload, and sends that", async ({
  context,
  page,
}, testInfo) => {
  // Three uploads, a reload and a send take most of the usual limit.
  test.slow();
  const a = await newAudience("Draft");
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: [],
  });
  // Two sections, so the draft is saved on changing section as well as on typing.
  const [first, last] = [randomUUID(), randomUUID()];
  const { saveForm } = await import("../../server/actions/tasks.ts");
  const saved = await saveForm(
    getDb(),
    { memberId: officer.id },
    {
      taskId: task.id,
      sections: [
        { id: first, title: "Files", nextSectionId: last },
        { id: last, title: "Finish", nextSectionId: null },
      ],
      questions: [
        { sectionId: first, kind: "file", label: "Transcript" },
        { sectionId: first, kind: "file", label: "Resume" },
        { sectionId: last, kind: "short", label: "Notes" },
      ],
    },
  );
  expect(saved).toMatchObject({ ok: true });

  // A reload with unsent answers may ask first.
  page.on("dialog", (dialog) => void dialog.accept());
  // Server actions still on their way, so a reload can't cut off a deletion.
  const pending = new Set<unknown>();
  page.on("request", (request) => {
    if (request.headers()["next-action"]) pending.add(request);
  });
  page.on("requestfinished", (request) => pending.delete(request));
  page.on("requestfailed", (request) => pending.delete(request));

  // Neither question is required, so each is named as optional.
  const transcript = page.getByRole("group", {
    name: "Transcript (Optional)",
    exact: true,
  });
  const resume = page.getByRole("group", {
    name: "Resume (Optional)",
    exact: true,
  });
  const button = (question: typeof resume, name: string) =>
    question.getByRole("button", { name, exact: true });
  const next = page.getByRole("button", { name: "Next: Finish", exact: true });
  try {
    await signIn(context, a.member.email);
    await page.goto(`/tasks/${task.id}/answer`);
    for (const [question, name] of [
      [transcript, "transcript.pdf"],
      [resume, "resume.pdf"],
    ] as const) {
      const pick = question
        .getByRole("button", { name: /^choose (a )?file$/i })
        .filter({ visible: true });
      await choose(page, () => click(pick), name);
      await expect(button(question, `Remove ${name}`)).toBeVisible();
    }
    await click(next);
    await click(page.getByRole("button", { name: /^Back$/ }));

    await click(button(transcript, "Remove transcript.pdf"));
    await expect(button(transcript, "Remove transcript.pdf")).toHaveCount(0);
    await choose(
      page,
      () => click(button(resume, "Replace resume.pdf")),
      "newer.pdf",
    );
    await expect(button(resume, "Remove newer.pdf")).toBeVisible();
    await expect.poll(() => pending.size).toBe(0);

    await page.reload();
    await expect(button(resume, "Remove newer.pdf")).toBeVisible();
    await expect(button(transcript, "Remove transcript.pdf")).toHaveCount(0);
    await shot(page, testInfo, "draft files after a reload");
    await click(next);
    await click(page.getByRole("button", { name: "Send answers" }));
    await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
    const [one, two] = await readQuestions(task.id);
    await expect
      .poll(async () => (await readSubmissions(task.id))[0]?.answers)
      .toMatchObject({ [two!.id]: { name: "newer.pdf" } });
    expect((await readSubmissions(task.id))[0]!.answers).not.toHaveProperty(
      one!.id,
    );
  } finally {
    await tidyUploads(task.id);
  }
});

test("Confirm a member who chooses a PDF over 10 MB is told so, and nothing is uploaded", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience("Big");
  const officer = await makeOfficer();
  const task = await makeFormTask({
    officer,
    members: [a.member],
    questions: QUESTIONS,
  });
  await signIn(context, a.member.email);
  await page.goto(`/tasks/${task.id}/answer`);
  const chooser = page.waitForEvent("filechooser");
  await click(
    page
      .getByRole("button", { name: /^choose (a )?files?$/i })
      .filter({ visible: true }),
  );
  await (
    await chooser
  ).setFiles({
    name: "handbook.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.alloc(11 * 1024 * 1024, 1),
  });
  await expect(main(page).getByText(/over 10 MB/)).toBeVisible();
  await shot(page, testInfo, "pdf too big");
  expect(await uploads(task.id, a.member.id)).toEqual([]);
});

test("Confirm only the member and an approver can open an uploaded file, and anyone else finds nothing", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const s = await sentTranscript();
  try {
    await signIn(context, s.officer.email);
    await page.goto(s.submissionPath);
    await expect(
      main(page).getByRole("link", { name: new RegExp(s.name) }),
    ).toBeVisible();
    await expect(main(page).getByText("PDF · 412 KB")).toBeVisible();
    await shot(page, testInfo, "submission with a file");
    const opened = await context.request.get(s.filePath, { maxRedirects: 0 });
    expect([302, 303, 307]).toContain(opened.status());
    expect(opened.headers().location).toContain(r2URL);

    const member = await asPerson(
      browser,
      testInfo,
      s.a.member.email,
      `/tasks/${s.task.id}`,
    );
    try {
      const own = await member.context.request.get(s.filePath);
      expect(own.status()).toBe(200);
      expect((await own.body()).length).toBe(412 * 1024);
    } finally {
      await member.context.close();
    }

    // Another member, and someone who sets tasks but can't approve answers.
    const stranger = await makeMember({ lastName: `S${tag()}`, signIn: true });
    const maker = await makeMember({ lastName: `M${tag()}`, signIn: true });
    const [role] = await getDb()
      .insert(roles)
      .values({ name: `Upload maker ${tag()}` })
      .returning({ id: roles.id });
    await getDb()
      .insert(rolePermissions)
      .values({ roleId: role!.id, permission: "create-tasks" });
    await getDb()
      .insert(grants)
      .values({ roleId: role!.id, termId: THIS_TERM, memberId: maker.id });
    for (const person of [stranger, maker]) {
      const other = await browser.newContext(testInfo.project.use);
      try {
        await signIn(other, person.email);
        const refused = await other.request.get(s.filePath, {
          maxRedirects: 0,
        });
        expect(refused.status()).toBe(404);
      } finally {
        await other.close();
      }
    }

    const nobody = await browser.newContext(testInfo.project.use);
    try {
      const refused = await nobody.request.get(s.filePath, {
        maxRedirects: 0,
      });
      expect(refused.status()).not.toBe(200);
      expect(refused.headers().location ?? "").not.toContain(r2URL);
    } finally {
      await nobody.close();
    }

    const missing = await context.request.get(
      `/tasks/${s.task.id}/files/${randomUUID()}`,
      { maxRedirects: 0 },
    );
    expect(missing.status()).toBe(404);
  } finally {
    await tidyUploads(s.task.id);
  }
});

test("Confirm approving deletes the member's files and says so, and the file's name stays with the day it was deleted", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const s = await sentTranscript();
  try {
    await signIn(context, s.officer.email);
    await page.goto(s.submissionPath);
    await click(page.getByRole("button", { name: "Approve", exact: true }));
    await expect(
      page.getByText(`Approved. ${s.memberName}'s files were deleted.`),
    ).toBeVisible();
    await expect(answerRow(page, s.name)).toContainText(DELETED);
    await expect(
      main(page).getByRole("link", { name: new RegExp(s.name) }),
    ).toHaveCount(0);
    await shot(page, testInfo, "file deleted after approval");
    const gone = await context.request.get(s.filePath, { maxRedirects: 0 });
    expect(gone.status()).toBe(404);

    const member = await asPerson(
      browser,
      testInfo,
      s.a.member.email,
      `/tasks/${s.task.id}`,
    );
    try {
      await expect(answerRow(member.page, s.name)).toContainText(DELETED);
      await shot(member.page, testInfo, "member sees deleted file");
    } finally {
      await member.context.close();
    }
  } finally {
    await tidyUploads(s.task.id);
  }
});

test("Confirm approving a task whose files go when it closes keeps the file open to the approver", async ({
  context,
  page,
}) => {
  const s = await sentTranscript("when-task-closes");
  try {
    await signIn(context, s.officer.email);
    await page.goto(s.submissionPath);
    await click(page.getByRole("button", { name: "Approve", exact: true }));
    await expect(page.getByText("Approved.", { exact: true })).toBeVisible();
    await expect(
      main(page).getByRole("link", { name: new RegExp(s.name) }),
    ).toBeVisible();
    await expect(main(page).getByText(DELETED)).toHaveCount(0);
    const [upload] = await uploads(s.task.id, s.a.member.id);
    expect(upload!.deletedAt).toBeNull();
  } finally {
    await tidyUploads(s.task.id);
  }
});

test("Confirm an uploaded file is still in the form after a reload before sending, and shows as not sent if the task closes first", async ({
  context,
  page,
}, testInfo) => {
  const { task, question } = await answering(context, page);
  try {
    const pick = question
      .getByRole("button", { name: /^choose (a )?file$/i })
      .filter({ visible: true });
    await choose(page, () => click(pick), "kept.pdf");
    const remove = question.getByRole("button", {
      name: "Remove kept.pdf",
      exact: true,
    });
    await expect(remove).toBeVisible();
    await page.reload();
    await expect(remove).toBeVisible();
    await expect(page.getByLabel("Full name")).toHaveValue("Fran");

    await getDb().$client.query(
      "update tasks set term_id = $2, due_on = '2026-03-01' where id = $1",
      [task.id, LAST_TERM],
    );
    await click(page.getByRole("button", { name: "Send answers" }));
    await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
    await expect(
      main(page).getByRole("heading", { name: "What you typed" }),
    ).toBeVisible();
    // The form just left stays in the page, hidden.
    await expect(
      main(page).getByText("kept.pdf").filter({ visible: true }),
    ).toBeVisible();
    await expect(
      main(page)
        .getByText("Not sent", { exact: true })
        .filter({ visible: true }),
    ).toBeVisible();
    await shot(page, testInfo, "file not sent");
  } finally {
    await tidyUploads(task.id);
  }
});

test("Confirm a file uploaded and not sent is still in the form after opening other pages and going Back, and Send answers sends it", async ({
  context,
  page,
}, testInfo) => {
  const { task, question } = await answering(context, page);
  try {
    const pick = question
      .getByRole("button", { name: /^choose (a )?file$/i })
      .filter({ visible: true });
    await choose(page, () => click(pick), "kept.pdf");
    const remove = question.getByRole("button", {
      name: "Remove kept.pdf",
      exact: true,
    });
    await expect(remove).toBeVisible();

    // By links only: a page load would not leave the form to be gone back to.
    await page.evaluate(() => {
      document.documentElement.dataset.sameLoad = "yes";
    });
    const passed = [new URL(page.url()).pathname];
    // The phone's tab bar and the desktop's sidebar both hold these.
    const nav = page.getByRole("navigation", {
      name: isPhone(page) ? "Main pages" : "Menu",
    });
    for (const name of ["Home", "Events", "What I owe"]) {
      const link = nav.getByRole("link", { name: new RegExp(`^${name}`) });
      const href = (await link.getAttribute("href"))!;
      await click(link);
      await expect(page).toHaveURL((url) => url.pathname === href);
      passed.push(href);
    }
    for (const path of passed.slice(0, -1).reverse()) {
      await page.goBack();
      await expect(page).toHaveURL((url) => url.pathname === path);
    }
    await expect(page.locator("html")).toHaveAttribute("data-same-load", "yes");

    await expect(remove).toBeVisible();
    await page.getByLabel("Full name").fill("Fran Back");
    await expect(remove).toBeVisible();
    await shot(page, testInfo, "unsent file after going back");

    await click(page.getByRole("button", { name: "Send answers" }));
    await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
    const [name, transcript] = task.questions;
    await expect
      .poll(async () => (await readSubmissions(task.id))[0]?.answers)
      .toMatchObject({
        [name!.id]: "Fran Back",
        [transcript!.id]: { name: "kept.pdf" },
      });
  } finally {
    await tidyUploads(task.id);
  }
});

test("Confirm removing an answered file question asks with its count of answers and files, and reopening after approval deleted a file says it doesn't come back", async ({
  context,
  page,
}, testInfo) => {
  const s = await sentTranscript("when-task-closes");
  const kept = await sentTranscript();
  try {
    await signIn(context, s.officer.email);
    await page.goto(`/tasks/${s.task.id}/form`);
    await click(
      page
        .getByRole("link", { name: /2\. Transcript/ })
        .or(page.getByRole("button", { name: /2\. Transcript/ }))
        .first(),
    );
    await click(page.getByRole("button", { name: "More", exact: true }));
    await click(page.getByRole("menuitem", { name: "Delete" }));
    await click(page.getByRole("button", { name: "Save form" }));
    const ask = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await expect(ask).toContainText("Removed · 1 answer and 1 file");
    await click(ask.getByRole("button", { name: "Cancel" }));

    await context.clearCookies();
    await signIn(context, kept.officer.email);
    await page.goto(kept.submissionPath);
    await click(page.getByRole("button", { name: "Approve", exact: true }));
    await expect(answerRow(page, kept.name)).toContainText(DELETED);
    await click(
      page.getByRole("button", { name: /^Reopen/ }).filter({ visible: true }),
    );
    await expect(ask).toHaveAccessibleDescription(
      /is told\.\s*The file they sent was deleted when it was approved/,
    );
    await expect(ask).toContainText(
      "The file they sent was deleted when it was approved, and it doesn't come back. If you need it again, send the answers back after you reopen them.",
    );
    await shot(page, testInfo, "reopen after a deleted file");
  } finally {
    await tidyUploads(s.task.id);
    await tidyUploads(kept.task.id);
  }
});

test("Confirm a file that approving deleted shows as deleted in the form once the answers are reopened", async ({
  context,
  page,
}, testInfo) => {
  const s = await sentTranscript();
  try {
    await signIn(context, s.a.member.email);
    await page.goto(`/tasks/${s.task.id}/answer`);
    // An edit left unsent, kept with the file on it.
    await page.getByLabel("Full name").fill("Fran again");
    await page.goto(`/tasks/${s.task.id}`);

    const actions = await import("../../server/actions/tasks.ts");
    for (const action of ["approveSubmission", "reopenSubmission"] as const) {
      const r = await actions[action](
        getDb(),
        { memberId: s.officer.id },
        { taskId: s.task.id, memberId: s.a.member.id },
      );
      expect(r).toMatchObject({ ok: true });
    }

    await page.goto(`/tasks/${s.task.id}/answer`);
    const question = page.getByRole("group", {
      name: "Transcript",
      exact: true,
    });
    await expect(question).toContainText(s.name);
    await expect(question.getByText("Deleted", { exact: true })).toBeVisible();
    await expect(
      question.getByRole("link", { name: new RegExp(s.name) }),
    ).toHaveCount(0);
    await shot(page, testInfo, "deleted-file-in-form");
  } finally {
    await tidyUploads(s.task.id);
  }
});

/**
 * The member opens the form holding the file they sent, uploads a replacement
 * and leaves without sending it. Approving then deletes both files, and the
 * answers are reopened. The caller has signed the member in.
 */
async function replacedThenReopened(
  page: Page,
  s: Awaited<ReturnType<typeof sentTranscript>>,
  type?: () => Promise<void>,
) {
  // Leaving with unsent answers may ask first.
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(`/tasks/${s.task.id}/answer`);
  await type?.();
  const question = page.getByRole("group", { name: "Transcript", exact: true });
  const button = (name: string) =>
    question.getByRole("button", { name, exact: true });
  await choose(
    page,
    () => click(button(`Replace ${s.name}`)),
    "replacement.pdf",
  );
  await expect(button("Remove replacement.pdf")).toBeVisible();
  await page.goto(`/tasks/${s.task.id}`);

  const actions = await import("../../server/actions/tasks.ts");
  for (const action of ["approveSubmission", "reopenSubmission"] as const) {
    const r = await actions[action](
      getDb(),
      { memberId: s.officer.id },
      { taskId: s.task.id, memberId: s.a.member.id },
    );
    expect(r).toMatchObject({ ok: true });
  }
  const files = await uploads(s.task.id, s.a.member.id);
  expect(files, "the sent file and its replacement").toHaveLength(2);
  for (const file of files) expect(file.deletedAt).not.toBeNull();

  await page.goto(`/tasks/${s.task.id}/answer`);
  return question;
}

/** The form's file question holds the file that was sent, as deleted. */
async function expectSentFileDeleted(question: Locator, name: string) {
  await expect(question).toContainText(name);
  await expect(question.getByText("Deleted", { exact: true })).toBeVisible();
  await expect(question.getByText("replacement.pdf")).toHaveCount(0);
  await expect(
    question.getByRole("link", { name: new RegExp(name) }),
  ).toHaveCount(0);
}

/** "Send answers" goes through, with the file they sent still the answer. */
async function sendReopened(
  page: Page,
  s: Awaited<ReturnType<typeof sentTranscript>>,
  fullName: string,
) {
  await click(page.getByRole("button", { name: "Send answers" }));
  await expect(page).toHaveURL(new RegExp(`/tasks/${s.task.id}$`));
  const [name, transcript] = s.task.questions;
  await expect
    .poll(async () => (await readSubmissions(s.task.id))[0]?.answers)
    .toMatchObject({
      [name!.id]: fullName,
      [transcript!.id]: { fileId: s.fileId, name: s.name },
    });
}

test("Confirm a replacement never sent is gone once approving deleted it, leaving the sent file shown as deleted, and the typed answers are kept and send", async ({
  context,
  page,
}, testInfo) => {
  const s = await sentTranscript();
  try {
    await signIn(context, s.a.member.email);
    // An edit left unsent, kept with the replacement.
    const question = await replacedThenReopened(page, s, () =>
      page.getByLabel("Full name").fill("Fran again"),
    );
    await expectSentFileDeleted(question, s.name);
    await expect(page.getByLabel("Full name")).toHaveValue("Fran again");
    await expect(
      page.getByText(/Your answers from .+ are still here\./),
    ).toBeVisible();
    await shot(page, testInfo, "typed answers beside the deleted file");
    await sendReopened(page, s, "Fran again");
  } finally {
    await tidyUploads(s.task.id);
  }
});

test("Confirm a replacement uploaded and never sent isn't offered as still here once approving deleted it, and the reopened answers send", async ({
  context,
  page,
}, testInfo) => {
  const s = await sentTranscript();
  try {
    await signIn(context, s.a.member.email);
    const question = await replacedThenReopened(page, s);
    await expectSentFileDeleted(question, s.name);
    // Nothing else differs from what they sent.
    await expect(page.getByText(/are still here/)).toHaveCount(0);
    await shot(page, testInfo, "no replacement in the reopened form");
    await sendReopened(page, s, "Fran");
  } finally {
    await tidyUploads(s.task.id);
  }
});

test("Confirm leaving while a file uploads and coming back shows no upload stuck, and the file can be chosen again", async ({
  context,
  page,
}) => {
  const { task, question } = await answering(context, page);
  try {
    // The file's bytes never arrive.
    await page.route(`${r2URL}/**`, (route) =>
      route.request().method() === "PUT" ? undefined : route.continue(),
    );
    const pick = question
      .getByRole("button", { name: /^choose (a )?file$/i })
      .filter({ visible: true });
    const started = page.waitForRequest(
      (r) => r.method() === "PUT" && r.url().startsWith(r2URL),
    );
    await choose(page, () => click(pick), "slow.pdf");
    await started;
    await click(control(page, /^Cancel$/).first());
    await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
    await page.unroute(`${r2URL}/**`);
    await page.goto(`/tasks/${task.id}/answer`);

    await expect(page.getByLabel("Full name")).toHaveValue("Fran");
    await expect(page.getByText(/Uploading/)).toHaveCount(0);
    await expect(page.getByRole("progressbar")).toHaveCount(0);
    await choose(page, () => click(pick), "slow.pdf");
    await expect(
      question.getByRole("button", { name: "Remove slow.pdf", exact: true }),
    ).toBeVisible();
  } finally {
    await tidyUploads(task.id);
  }
});
