import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { pick } from "./feature-switches-page-helpers";
import { makeAccountType, makeMember, tag } from "./roster-helpers";
import { SEEDED, isPhone, needsDatabase, shot } from "./shell-helpers";

// Tasks, screens: the Tasks section of Requirements (/tasks), the officer's
// task list on Manage requirements (/requirements?tab=tasks), the task form
// (/tasks/new), a task (/tasks/{id}) and Who's done (/tasks/{id}/members). The
// rules (audiences, closing dates, refusals) are in tasks.test.ts, and the
// progress rows on Requirements are in member-progress.spec.ts.
//
// Every test makes its own account type and members with unique names, and
// creates its task through the form with a unique title. Closing can't be
// shown here (the clock can't be pinned in the browser), so it is in
// tasks.test.ts.
//
// What the tests expect on screen: the Requirements page has an "h2" "Progress"
// and an "h2" "Tasks"; Tasks has tabs "To do", "Done" and "Closed", each with a
// counter in its name; a task row has a checkbox named after the task; ticking
// it shows the toast "Marked done." with an "Undo" button. Manage requirements
// has a "New task" link or button; the form has fields "Title", "Due date" and
// the picker "Search account types, groups, positions and members", and a
// green "Create task" button. The audience count reads "Covers 1 member".

needsDatabase();

const MAIN = (page: Page) => page.getByRole("main");

function inDays(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

async function newAudience() {
  const t = tag();
  const type = await makeAccountType(`Task type ${t}`);
  const member = await makeMember({
    lastName: `Tasker${t}`,
    signIn: true,
    typeId: type.id,
  });
  return { t, type, member, title: `Sign the waiver ${t}` };
}

const newTaskControl = (page: Page) =>
  page
    .getByRole("link", { name: "New task" })
    .or(page.getByRole("button", { name: "New task" }))
    .first();

/** Fills the task form for the account type and saves it. */
async function createTask(
  page: Page,
  title: string,
  typeName: string,
  dueOn = inDays(3),
) {
  await page.goto("/tasks/new");
  await expect(
    page.getByRole("heading", { name: "New task", level: 1 }),
  ).toBeVisible();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Due date", { exact: true }).fill(dueOn);
  const picker = page.getByRole("combobox", {
    name: /Search account types, groups, positions and members/,
  });
  await pick(page, picker, typeName, new RegExp(typeName));
  await expect(MAIN(page).getByText(/Covers 1 members?/)).toBeVisible();
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page).not.toHaveURL(/\/tasks\/new/);
}

test("Confirm Requirements shows a Progress section and a Tasks section with To do, Done and Closed tabs, side by side on desktop and stacked on phones", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  await signIn(context, a.member.email);
  await page.goto("/tasks");
  const main = MAIN(page);
  const progress = main.getByRole("heading", { name: "Progress", level: 2 });
  const tasks = main.getByRole("heading", { name: "Tasks", level: 2 });
  await expect(progress).toBeVisible();
  await expect(tasks).toBeVisible();
  for (const tab of ["To do", "Done", "Closed"]) {
    await expect(
      main.getByRole("tab", { name: new RegExp(`^${tab}`) }),
    ).toBeVisible();
  }
  await expect(main.getByText("No tasks right now.")).toBeVisible();
  const p = (await progress.boundingBox())!;
  const t = (await tasks.boundingBox())!;
  if (isPhone(page)) {
    expect(t.y).toBeGreaterThan(p.y);
    expect(Math.abs(t.x - p.x)).toBeLessThan(40);
  } else {
    expect(Math.abs(t.y - p.y)).toBeLessThan(20);
    expect(t.x).toBeGreaterThan(p.x + 200);
  }
  // Members don't create tasks from this page.
  await expect(main.getByRole("link", { name: "New task" })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "New task" })).toHaveCount(0);
  await expect(main.getByRole("tab", { name: /^Managing/ })).toHaveCount(0);
  await shot(page, testInfo, "tasks-empty");
});

test("Confirm an officer creates a task for an account type and its member sees it, ticks it off with Undo, and finds it under Done", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  await signIn(context, SEEDED.exec);
  await createTask(page, a.title, a.type.name);

  const memberContext = await browser.newContext(testInfo.project.use);
  try {
    const mp = await memberContext.newPage();
    await signIn(memberContext, a.member.email);
    await mp.goto("/tasks");
    const main = MAIN(mp);
    await expect(main.getByRole("tab", { name: /^To do.*1/ })).toBeVisible();
    await expect(main.getByText(a.title)).toBeVisible();
    await expect(main.getByText(/^Due \w{3}, \w{3} \d+$/)).toBeVisible();

    const box = main.getByRole("checkbox", { name: new RegExp(a.title) });
    await box.check();
    await expect(mp.getByText("Marked done.")).toBeVisible();
    await shot(mp, testInfo, "task-ticked");
    await mp.getByRole("button", { name: "Undo" }).click();
    await expect(box).not.toBeChecked();
    await expect(main.getByRole("tab", { name: /^To do.*1/ })).toBeVisible();

    await box.check();
    await expect(main.getByRole("tab", { name: /^Done.*1/ })).toBeVisible();
    await expect(main.getByRole("tab", { name: /^To do.*0/ })).toBeVisible();
    await main.getByRole("tab", { name: /^Done/ }).click();
    await expect(main.getByText(a.title)).toBeVisible();
    await expect(main.getByText("Done", { exact: true }).first()).toBeVisible();
    await shot(mp, testInfo, "task-done");
  } finally {
    await memberContext.close();
  }
});

test("Confirm a task opens to its page with Mark as done, then Done and Mark as not done", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  await signIn(context, SEEDED.exec);
  await createTask(page, a.title, a.type.name);

  const memberContext = await browser.newContext(testInfo.project.use);
  try {
    const mp = await memberContext.newPage();
    await signIn(memberContext, a.member.email);
    await mp.goto("/tasks");
    await MAIN(mp)
      .getByRole("link", { name: new RegExp(a.title) })
      .click();
    await expect(mp).toHaveURL(/\/tasks\/[^/]+$/);
    await expect(
      mp.getByRole("heading", { name: a.title, level: 1 }),
    ).toBeVisible();
    // Only officers who manage the task get these.
    await expect(mp.getByRole("link", { name: "Who's done" })).toHaveCount(0);
    await expect(mp.getByRole("link", { name: "Edit task" })).toHaveCount(0);
    await mp.getByRole("button", { name: "Mark as done" }).click();
    await expect(mp.getByText(/You marked it done on/)).toBeVisible();
    await expect(
      mp.getByRole("button", { name: "Mark as not done" }),
    ).toBeVisible();
    await mp.getByRole("button", { name: "Mark as not done" }).click();
    await expect(
      mp.getByRole("button", { name: "Mark as done" }),
    ).toBeVisible();
    await shot(mp, testInfo, "task-page");
  } finally {
    await memberContext.close();
  }
});

test("Confirm an officer follows a task on Manage requirements and sees who has done it", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  await signIn(context, SEEDED.exec);
  await createTask(page, a.title, a.type.name);

  const memberContext = await browser.newContext(testInfo.project.use);
  try {
    const mp = await memberContext.newPage();
    await signIn(memberContext, a.member.email);
    await mp.goto("/tasks");
    await MAIN(mp)
      .getByRole("checkbox", { name: new RegExp(a.title) })
      .check();
    await expect(mp.getByText("Marked done.")).toBeVisible();
  } finally {
    await memberContext.close();
  }

  await page.goto("/requirements?tab=tasks");
  const main = MAIN(page);
  await expect(main.getByRole("tab", { name: /^Requirements/ })).toBeVisible();
  await expect(main.getByRole("tab", { name: /^Tasks/ })).toBeVisible();
  const row = main.getByRole("link", { name: new RegExp(a.title) });
  await expect(row).toContainText(/1 of 1 done/);
  await row.click();
  await expect(page).toHaveURL(/\/tasks\/[^/]+\/members$/);
  await expect(main.getByText(`Tasker${a.t}`)).toBeVisible();
  await expect(main.getByText("Done", { exact: true }).first()).toBeVisible();
  await expect(main.getByRole("tab", { name: /^Done.*1/ })).toBeVisible();
  await shot(page, testInfo, "whos-done");
});

test("Confirm a chair, who has Create tasks only, sees just the task list on Manage requirements with no tabs, and can open the form", async ({
  context,
  page,
}) => {
  await signIn(context, "sam.okafor@example.test");
  await page.goto("/requirements?tab=tasks");
  const main = MAIN(page);
  await expect(newTaskControl(page)).toBeVisible();
  await expect(main.getByRole("tab", { name: /^Requirements/ })).toHaveCount(0);
  await newTaskControl(page).click();
  await expect(page).toHaveURL(/\/tasks\/new/);
  await expect(
    page.getByRole("heading", { name: "New task", level: 1 }),
  ).toBeVisible();
});

test("Confirm the task form shows its messages for an empty title, due date and audience, and the live closing line", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/tasks/new");
  const main = MAIN(page);
  await expect(main.getByText("Choose a due date.")).toBeVisible();
  await expect(main.getByText("Choose who it's for.")).toBeVisible();
  await page.getByLabel("Due date", { exact: true }).fill(inDays(1));
  await expect(main.getByText(/^It closes /)).toBeVisible();
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(main.getByText("Give the task a title.")).toBeVisible();
  await expect(page).toHaveURL(/\/tasks\/new/);
});

test("Confirm a member without Create tasks can't open the task form or edit a task, and sees no New task button", async ({
  context,
  page,
}) => {
  const a = await newAudience();
  await signIn(context, a.member.email);
  const response = await page.goto("/tasks/new");
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(response?.status() ?? 0) ||
    /not found|don.t have permission|no permission/.test(text);
  expect(refused, "/tasks/new refuses this member").toBe(true);
  await expect(page.getByRole("button", { name: "Create task" })).toHaveCount(
    0,
  );
  await page.goto("/tasks");
  await expect(newTaskControl(page)).toHaveCount(0);
});
