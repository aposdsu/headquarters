import { readFile } from "node:fs/promises";
import type { Browser, Locator, Page, TestInfo } from "@playwright/test";
import { eq } from "drizzle-orm";
import Papa from "papaparse";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  rolePermissions,
  roles,
  taskCompletions,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { THIS_TERM, makeMember, tag } from "./roster-helpers";
import {
  byId,
  makeFormTask,
  makeOfficer,
  newAudience,
  readSubmissions,
  sendAnswers,
  type Question,
} from "./task-forms-helpers";
import {
  click,
  control,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";

// Reviewing a form's submissions, screens: the task's table (/tasks/{id}/members), the page for one
// submission (/tasks/{id}/members/{memberId}), and Manage requirements for someone who approves.
// What is refused, recorded and told is in form-review.test.ts.
//
// What the tests expect on screen:
// - someone with "Approve form answers" has "Manage requirements" in the menu; its task rows open
//   the task's table, and a row of a member who sent the form links to their submission;
// - the submission page is titled with the member's name and shows their answers. While it waits it
//   has "Approve" and "Send back…". Approving toasts "Approved.";
// - "Send back…" opens a dialog "Send back to <name>?" with a "What needs to change?" field, "Cancel"
//   and "Send back";
// - once decided by someone, an approved submission shows the label "Approved" and, beside it,
//   "by <name>, <day>";
// - an approved one has "Reopen…", whose dialog is confirmed with "Reopen";
// - for the task's named approver, the table has "Download CSV" without "Download CSVs".

needsDatabase();

const main = (page: Page) => page.getByRole("main");

const QUESTIONS: Question[] = [
  { kind: "short", label: "Full name", required: true },
  { kind: "paragraph", label: "Notes" },
];

/** A member with a sign-in whose grants are exactly these, this term. */
async function makeWith(lastName: string, ...permissions: string[]) {
  const db = getDb();
  const member = await makeMember({ lastName, signIn: true });
  const [role] = await db
    .insert(roles)
    .values({ name: `Review ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values(
      permissions.map((permission) => ({ roleId: role!.id, permission })),
    );
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: member.id });
  return member;
}

/** A form task with one member's answers waiting, and a named approver with that permission only. */
async function waitingTask() {
  const a = await newAudience("Waiting");
  const officer = await makeOfficer();
  const approver = await makeWith(`Approver${a.t}`, "approve-form-answers");
  const task = await makeFormTask({
    officer,
    approver,
    members: [a.member],
    questions: QUESTIONS,
    title: `Waiver ${a.t}`,
  });
  const answer = `Answer ${a.t}`;
  await sendAnswers(
    task.id,
    a.member,
    byId(task.questions, { "Full name": answer, Notes: "Page 1 signed." }),
  );
  const memberName = `Fran ${a.member.lastName}`;
  const path = `/tasks/${task.id}/members/${a.member.id}`;
  return { a, officer, approver, task, answer, memberName, path };
}

const completions = async (taskId: string) =>
  (
    await getDb()
      .select()
      .from(taskCompletions)
      .where(eq(taskCompletions.taskId, taskId))
  ).map((c) => c.memberId);

/** The member's row in the task's table; their name is also in the line under the title. */
const memberRow = (page: Page, lastName: string) =>
  main(page).getByRole("row", { name: new RegExp(lastName) });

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

test("Confirm someone who only approves form answers goes from the menu to a task's table, opens a member's submission and approves it, which ticks off their task", async ({
  context,
  page,
}, testInfo) => {
  const s = await waitingTask();
  await signIn(context, s.approver.email);
  await page.goto("/");
  const menu = await openMenu(page);
  await click(menu.getByRole("link", { name: "Manage requirements" }));
  await click(main(page).getByRole("link", { name: new RegExp(s.task.title) }));
  await expect(page).toHaveURL(new RegExp(`/tasks/${s.task.id}/members$`));
  const row = memberRow(page, s.a.member.lastName);
  await expect(row).toContainText("Waiting for approval");
  await shot(page, testInfo, "submissions table");
  await click(
    main(page).getByRole("link", { name: new RegExp(s.a.member.lastName) }),
  );

  await expect(page).toHaveURL(new RegExp(`${s.path}$`));
  await expect(
    page.getByRole("heading", { name: s.memberName, level: 1 }),
  ).toBeVisible();
  await expect(main(page).getByText(s.answer)).toBeVisible();
  await expect(main(page).getByText("Page 1 signed.")).toBeVisible();
  await expect(control(page, "Send back…")).toBeVisible();
  // The way back is named after the task and goes to its table.
  await expect(
    main(page).getByRole("link", { name: s.task.title }).first(),
  ).toHaveAttribute("href", `/tasks/${s.task.id}/members`);
  await shot(page, testInfo, "submission waiting");
  await click(page.getByRole("button", { name: "Approve", exact: true }));

  await expect(page.getByText("Approved.").first()).toBeVisible();
  await expect(
    main(page).getByText("Approved", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  await expect.poll(() => completions(s.task.id)).toEqual([s.a.member.id]);
});

test("Confirm someone who isn't the named approver approves a submission, and it shows who approved it", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const s = await waitingTask();
  const lastName = `Stand-in${s.a.t}`;
  const other = await makeWith(lastName, "approve-form-answers");
  await signIn(context, other.email);
  await page.goto(s.path);
  await click(page.getByRole("button", { name: "Approve", exact: true }));
  await expect(page.getByText("Approved.").first()).toBeVisible();

  const viewer = await asPerson(browser, testInfo, s.approver.email, s.path);
  try {
    const vp = viewer.page;
    await expect(
      main(vp).getByText("Approved", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      main(vp).getByText(new RegExp(`by Pat ${lastName}`)),
    ).toBeVisible();
    await shot(vp, testInfo, "submission approved by");
  } finally {
    await viewer.context.close();
  }
});

test("Confirm a submission is sent back with a note, which the member sees on their task", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const s = await waitingTask();
  await signIn(context, s.approver.email);
  await page.goto(s.path);
  await click(control(page, "Send back…"));
  const dialog = page.getByRole("dialog", {
    name: `Send back to ${s.memberName}?`,
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
  await dialog.getByLabel("What needs to change?").fill("Sign page 2 too.");
  await shot(page, testInfo, "send back dialog");
  await click(dialog.getByRole("button", { name: "Send back", exact: true }));
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  const [row] = await readSubmissions(s.task.id);
  expect(row).toMatchObject({ state: "sent-back", note: "Sign page 2 too." });

  const member = await asPerson(
    browser,
    testInfo,
    s.a.member.email,
    `/tasks/${s.task.id}`,
  );
  try {
    await expect(
      main(member.page).getByText(/Sign page 2 too\./),
    ).toBeVisible();
    await expect(control(member.page, "Edit answers").first()).toBeVisible();
  } finally {
    await member.context.close();
  }
});

test("Confirm an approved submission is reopened, so it waits again and the task is unticked", async ({
  context,
  page,
}, testInfo) => {
  const s = await waitingTask();
  await signIn(context, s.approver.email);
  await page.goto(s.path);
  const color = (button: Locator) =>
    button.evaluate((el) => getComputedStyle(el).backgroundColor);
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  const green = await color(approve);
  await click(approve);
  await expect.poll(() => completions(s.task.id)).toEqual([s.a.member.id]);

  // Written once for each layout, with the other hidden.
  const reopen = page
    .getByRole("button", { name: "Reopen…", exact: true })
    .filter({ visible: true });
  await expect(reopen).toBeVisible();
  /** Under the answers on a phone; beside them, in a column, when wider. */
  const inPlace = async () => {
    const answers = (await main(page).getByText(s.answer).boundingBox())!;
    const button = (await reopen.boundingBox())!;
    if (isPhone(page)) expect(button.y).toBeGreaterThan(answers.y);
    else expect(button.x).toBeGreaterThan(answers.x + 200);
  };
  await inPlace();
  if (!isPhone(page)) {
    const desktop = page.viewportSize()!;
    await page.setViewportSize({ width: 768, height: 900 });
    await expect(reopen).toBeVisible();
    await inPlace();
    await page.setViewportSize(desktop);
  }
  expect(await color(reopen), "a default button").not.toBe(green);
  await reopen.click();
  const title = `Reopen ${s.memberName}'s answers?`;
  const dialog = page
    .getByRole("dialog", { name: title })
    .or(page.getByRole("alertdialog", { name: title }));
  await expect(dialog).toContainText(
    `They go back to waiting for approval, and the task is no longer done. ${s.memberName} is told.`,
  );
  await expect(dialog).toHaveAccessibleDescription(
    `They go back to waiting for approval, and the task is no longer done. ${s.memberName} is told.`,
  );
  // No file was deleted, so nothing is said about one.
  await expect(dialog).not.toContainText("The file was deleted on approval");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Reopen", exact: true });
  expect(await color(confirm), "a green button").toBe(green);
  await shot(page, testInfo, "reopen dialog");
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Reopened.", { exact: true })).toBeVisible();

  await expect(
    page.getByRole("button", { name: "Approve", exact: true }),
  ).toBeVisible();
  await expect(main(page).getByText(s.answer)).toBeVisible();
  await expect.poll(() => completions(s.task.id)).toEqual([]);
  const [row] = await readSubmissions(s.task.id);
  expect(row!.state).toBe("submitted");
});

test("Confirm the task's named approver downloads the submissions without 'Download CSVs', and another approver without it has no Download CSV", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const s = await waitingTask();
  await signIn(context, s.approver.email);
  await page.goto(`/tasks/${s.task.id}/members`);
  const button = page.getByRole("button", {
    name: "Download CSV",
    exact: true,
  });
  await expect(button).toBeVisible();
  const waitForFile = page.waitForEvent("download");
  await click(button);
  const download = await waitForFile;
  const csv = await readFile(await download.path(), "utf8");
  const rows = Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, ""), {
    header: true,
    skipEmptyLines: true,
  }).data;
  expect(rows).toEqual([
    expect.objectContaining({
      Member: s.memberName,
      Status: "Waiting for approval",
      "Full name": s.answer,
      Notes: "Page 1 signed.",
    }),
  ]);
  await shot(page, testInfo, "submissions downloaded");

  const other = await makeWith(`Other${s.a.t}`, "approve-form-answers");
  const second = await asPerson(
    browser,
    testInfo,
    other.email,
    `/tasks/${s.task.id}/members`,
  );
  try {
    await expect(memberRow(second.page, s.a.member.lastName)).toBeVisible();
    await expect(
      second.page.getByRole("button", { name: "Download CSV", exact: true }),
    ).toHaveCount(0);
  } finally {
    await second.context.close();
  }
});

test("Confirm someone without 'Approve form answers' sees the table with no way into a submission", async ({
  context,
  page,
}) => {
  const s = await waitingTask();
  // The officer who made the fixtures can approve, so use one who can't.
  const maker = await makeWith(`Maker${s.a.t}`, "create-tasks");
  await signIn(context, maker.email);
  await page.goto(`/tasks/${s.task.id}/members`);
  await expect(memberRow(page, s.a.member.lastName)).toBeVisible();
  await expect(
    main(page).getByRole("link", { name: new RegExp(s.a.member.lastName) }),
  ).toHaveCount(0);

  await page.goto(s.path);
  await expect(page.getByRole("heading").first()).toBeVisible();
  await expect(page.getByText(s.answer)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  await expect(control(page, "Send back…")).toHaveCount(0);
});
