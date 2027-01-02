import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { back } from "./discard-helpers";
import { loseAnswer } from "./lost-answer-helpers";
import { pick } from "./feature-switches-page-helpers";
import { makeAccountType, makeMember, tag } from "./roster-helpers";
import { SEEDED, isPhone, needsDatabase, shot } from "./shell-helpers";
import { dayDate } from "../../lib/term-dates.ts";
import { formTasksInEveryState } from "./form-row-helpers";
import { makeFormTask, makeOfficer } from "./task-forms-helpers";
import { REFUSED_OR_NOT_FOUND } from "./refused-page";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// Tasks, screens: the Tasks section of Requirements (/tasks), the officer's
// task list on Manage requirements (/requirements?tab=tasks), the task form
// (/tasks/new), a task (/tasks/{id}) and Completion (/tasks/{id}/members). The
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

/**
 * Opens a task from its row on Requirements. Phones go straight to its page;
 * tablet and desktop open it in the details panel, so the page is reached by
 * the panel's "Open full page".
 */
async function openTaskPage(page: Page, row: Locator) {
  await row.click();
  if (isPhone(page)) return;
  await expect(page).toHaveURL(/\/tasks\?(.*&)?task=/);
  await page
    .getByRole("dialog")
    .getByRole("link", { name: "Open full page" })
    .click();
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
  await fillAndCreate(page, title, typeName, dueOn);
}

async function fillAndCreate(
  page: Page,
  title: string,
  typeName: string,
  dueOn = inDays(3),
) {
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
  await expect(main.getByText("No tasks.", { exact: true })).toBeVisible();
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
    await openTaskPage(
      mp,
      MAIN(mp).getByRole("link", { name: new RegExp(a.title) }),
    );
    await expect(mp).toHaveURL(/\/tasks\/[^/]+$/);
    await expect(
      mp.getByRole("heading", { name: a.title, level: 1 }),
    ).toBeVisible();
    // Only officers who manage the task get these.
    await expect(
      mp.getByRole("link", { name: "Completion", exact: true }),
    ).toHaveCount(0);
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
  // Back finds the form empty, and saving it makes a second task.
  if (!isPhone(page)) {
    const second = `Second waiver ${a.t}`;
    await back(page);
    await expect(page).toHaveURL(/\/tasks\/new$/);
    await expect(page.getByLabel("Title")).toHaveValue("");
    await fillAndCreate(page, second, a.type.name);
    const saved = await getDb().$client.query(
      "select title from tasks where title in ($1, $2)",
      [a.title, second],
    );
    expect(saved.rows).toHaveLength(2);
  }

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
    REFUSED_OR_NOT_FOUND.test(text);
  expect(refused, "/tasks/new refuses this member").toBe(true);
  await expect(page.getByRole("button", { name: "Create task" })).toHaveCount(
    0,
  );
  await page.goto("/tasks");
  await expect(newTaskControl(page)).toHaveCount(0);
});

test("Confirm on Requirements a form's row has no checkbox, opens the task, and says when it was sent or sent back, with waiting forms last", async ({
  context,
  page,
}, testInfo) => {
  const a = await newAudience();
  const officer = await makeOfficer();
  const forms = await formTasksInEveryState(officer, a.member, a.t);
  await signIn(context, a.member.email);
  await page.goto("/tasks");
  const rows = MAIN(page).getByRole("listitem").filter({ hasText: a.t });
  // Waiting forms have nothing for the member to do, so they come last.
  await expect(rows).toContainText([
    forms.back.title,
    forms.unsent.title,
    forms.waiting.title,
  ]);
  const row = (title: string) => rows.filter({ hasText: title });
  // Sending a form and having it approved is what does it: nothing to tick.
  for (const task of Object.values(forms)) {
    await expect(row(task.title).getByRole("checkbox")).toHaveCount(0);
  }

  const waiting = row(forms.waiting.title);
  await expect(
    waiting.getByText("Waiting for approval", { exact: true }),
  ).toBeVisible();
  await expect(waiting).toContainText(/Sent \w{3}, \w{3} \d{1,2}/);
  // Once it's sent it isn't late, though its date has passed.
  await expect(waiting).not.toContainText("Overdue");
  await expect(waiting).not.toContainText("Due soon");

  const back = row(forms.back.title);
  await expect(back.getByText("Sent back", { exact: true })).toBeVisible();
  await expect(back).toContainText(
    new RegExp(
      `Sent back \\w{3}, \\w{3} \\d{1,2} · Was due ${dayDate(forms.back.dueOn)}`,
    ),
  );
  await expect(back).not.toContainText("Overdue");
  await shot(page, testInfo, "form-rows");

  await openTaskPage(page, waiting.getByRole("link").first());
  await expect(page).toHaveURL(new RegExp(`/tasks/${forms.waiting.id}$`));

  if (!isPhone(page)) return;
  // A title with no spaces wraps in its row, all of it readable.
  const long = `Transcript${"andproofofenrolment".repeat(3)}${a.t}`;
  await getDb().$client.query("update tasks set title = $2 where id = $1", [
    forms.unsent.id,
    long,
  ]);
  await page.goto("/tasks");
  const title = MAIN(page).getByText(long, { exact: true });
  await expect(title).toBeVisible();
  const laidOut = await title.evaluate((el) => {
    const text = document.createRange();
    text.selectNodeContents(el);
    const lines = [...text.getClientRects()];
    const row = el.closest("li")!.getBoundingClientRect();
    return {
      wraps: new Set(lines.map((line) => Math.round(line.top))).size > 1,
      inRow: lines.every((line) => line.right <= row.right + 0.5),
    };
  });
  expect(laidOut).toEqual({ wraps: true, inRow: true });
});

/** A task members tick off, for two of them, with the officer on its edit page. */
async function tickTask(ticked: number) {
  const a = await newAudience();
  const second = await makeMember({
    lastName: `Second${a.t}`,
    signIn: true,
    typeId: a.type.id,
  });
  const officer = await makeOfficer();
  const made = await makeFormTask({
    officer,
    members: [a.member, second],
    questions: [],
    title: `Bylaws ${a.t}`,
  });
  // The same task, done by ticking.
  await getDb().$client.query(
    "update tasks set how = 'tick', approver_member_id = null where id = $1",
    [made.id],
  );
  const { markTaskDone } = await import("../../server/actions/tasks.ts");
  for (const member of [a.member, second].slice(0, ticked)) {
    const r = await markTaskDone(
      getDb(),
      { memberId: member.id },
      { id: made.id },
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
  }
  const stored = async () => {
    const { rows } = await getDb().$client.query(
      `select t.how,
              (select count(*)::int from task_completions c where c.task_id = t.id) as ticks,
              (select count(*)::int from task_audiences u where u.task_id = t.id) as audience
         from tasks t where t.id = $1`,
      [made.id],
    );
    return rows[0] as { how: string; ticks: number; audience: number };
  };
  return { a, second, officer, id: made.id, stored };
}

const question = (page: Page, name: string) =>
  page
    .getByRole("dialog", { name })
    .or(page.getByRole("alertdialog", { name }));

test("Confirm changing a ticked task to a form asks first with how many ticked it, Cancel saving nothing, and asks nothing when nobody has", async ({
  context,
  page,
}, testInfo) => {
  const task = await tickTask(2);
  await signIn(context, task.officer.email);
  await page.goto(`/tasks/${task.id}/edit`);
  const how = page.getByLabel("Completion method");
  await how.selectOption({ label: "A form" });
  const save = MAIN(page).getByRole("button", { name: "Save changes" });
  await save.click();

  const ask = question(page, "Make this task a form?");
  await expect(ask).toContainText(
    "2 members have completed it. Their completions are removed for good, and they fill in the form instead.",
  );
  await expect(ask).toHaveAccessibleDescription(
    /2 members have completed it\. Their completions are removed/,
  );
  await shot(page, testInfo, "make-a-form-question");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/edit$`));
  await expect(how.locator("option:checked")).toHaveText("A form");
  expect(await task.stored()).toMatchObject({ how: "tick", ticks: 2 });

  await save.click();
  await ask.getByRole("button", { name: "Make it a form" }).click();
  await expect.poll(task.stored).toMatchObject({ how: "form", ticks: 0 });

  const untouched = await tickTask(0);
  await context.clearCookies();
  await signIn(context, untouched.officer.email);
  await page.goto(`/tasks/${untouched.id}/edit`);
  await how.selectOption({ label: "A form" });
  await save.click();
  await expect.poll(untouched.stored).toMatchObject({ how: "form" });
  await expect(question(page, "Make this task a form?")).toHaveCount(0);
});

test("Confirm changing who a ticked task is for and making it a form asks about both, who first, and saves nothing until both are answered", async ({
  context,
  page,
}) => {
  const task = await tickTask(2);
  const other = await makeAccountType(`Extra type ${task.a.t}`);
  await makeMember({
    lastName: `Extra${task.a.t}`,
    signIn: true,
    typeId: other.id,
  });
  await signIn(context, task.officer.email);
  await page.goto(`/tasks/${task.id}/edit`);
  const picker = page.getByRole("combobox", {
    name: /Search account types, groups, positions and members/,
  });
  await pick(page, picker, other.name, new RegExp(other.name));
  await page.getByLabel("Completion method").selectOption({ label: "A form" });
  const save = MAIN(page).getByRole("button", { name: "Save changes" });
  const who = question(page, "Save the audience?");
  const form = question(page, "Make this task a form?");
  const before = await task.stored();

  // Cancel on the first.
  await save.click();
  await expect(who).toBeVisible();
  await expect(who).toHaveAccessibleDescription(/1 member gets this task/);
  await expect(form).toHaveCount(0);
  await who.getByRole("button", { name: "Cancel" }).click();
  await expect(who).toBeHidden();
  expect(await task.stored()).toEqual(before);

  // Cancel on the second.
  await save.click();
  await who.getByRole("button", { name: "Save changes" }).click();
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/edit$`));
  expect(await task.stored()).toEqual(before);

  await save.click();
  await who.getByRole("button", { name: "Save changes" }).click();
  await form.getByRole("button", { name: "Make it a form" }).click();
  await expect
    .poll(task.stored)
    .toEqual({ how: "form", ticks: 0, audience: before.audience + 1 });
});

test("Confirm a double tap on Save changes in Save the audience? doesn't also answer Make this task a form?", async ({
  context,
  page,
}) => {
  const task = await tickTask(2);
  const other = await makeAccountType(`Extra type ${task.a.t}`);
  await makeMember({
    lastName: `Extra${task.a.t}`,
    signIn: true,
    typeId: other.id,
  });
  await signIn(context, task.officer.email);
  await page.goto(`/tasks/${task.id}/edit`);
  const picker = page.getByRole("combobox", {
    name: /Search account types, groups, positions and members/,
  });
  await pick(page, picker, other.name, new RegExp(other.name));
  await page.getByLabel("Completion method").selectOption({ label: "A form" });
  const before = await task.stored();
  await MAIN(page).getByRole("button", { name: "Save changes" }).click();

  await question(page, "Save the audience?")
    .getByRole("button", { name: "Save changes" })
    .dblclick();

  const form = question(page, "Make this task a form?");
  await expect(form).toBeVisible();
  await expect(
    form.getByRole("button", { name: "Make it a form" }),
  ).toBeEnabled();
  expect(await task.stored()).toEqual(before);
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toBeHidden();
  expect(await task.stored()).toEqual(before);
});

test("Confirm after making a task a form and saving its questions, Edit task opens ready to use with no dialog", async ({
  context,
  page,
}) => {
  const task = await tickTask(2);
  await signIn(context, task.officer.email);
  // By way of the task, so going back to Edit task is within the app.
  await page.goto(`/tasks/${task.id}`);
  const edit = MAIN(page).getByRole("link", { name: "Edit task" });
  // By role, which passes over the pages kept hidden behind this one.
  const how = page.getByRole("combobox", { name: "Completion method" });
  await edit.click();
  await how.selectOption({ label: "A form" });
  await MAIN(page).getByRole("button", { name: "Save changes" }).click();
  await question(page, "Make this task a form?")
    .getByRole("button", { name: "Make it a form" })
    .click();

  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/form$`));
  await page.getByRole("button", { name: "Add question" }).click();
  await page
    .getByRole("textbox", { name: "Question", exact: true })
    .fill("Full name");
  await page.getByRole("button", { name: "Save form" }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));
  await edit.click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}/edit$`));

  await expect(
    page.getByRole("dialog").or(page.getByRole("alertdialog")),
  ).toHaveCount(0);
  await expect(how.locator("option:checked")).toHaveText("A form");
  const save = MAIN(page).getByRole("button", { name: "Save changes" });
  await expect(save).toBeEnabled();
  await page
    .getByRole("textbox", { name: "Title", exact: true })
    .fill(`Bylaws again ${task.a.t}`);
  await save.click();
  await expect(page.getByText("Saved.", { exact: true }).last()).toBeVisible();
});

test("Confirm a task saved with its answer lost, then changed and saved again, says the first try went through, with a toast that stays and whose Edit opens what was kept", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "the same at both widths");
  const officer = await makeOfficer();
  const a = await newAudience();
  await signIn(context, officer.email);
  // A clock the test can move, to show the toast doesn't time out.
  await page.clock.install();
  await page.goto("/tasks/new");
  const lost = await loseAnswer(page, a.title);
  await page.getByLabel("Title").fill(a.title);
  await page.getByLabel("Due date", { exact: true }).fill(inDays(3));
  const picker = page.getByRole("combobox", {
    name: /Search account types, groups, positions and members/,
  });
  await pick(page, picker, a.type.name, new RegExp(a.type.name));
  await expect(MAIN(page).getByText(/Covers 1 members?/)).toBeVisible();
  const create = page.getByRole("button", { name: "Create task" });
  await create.click();
  await expect(
    page.getByText(
      "Couldn't save the task. Check your connection and try again.",
    ),
  ).toBeVisible();
  expect(lost.lost, "the answer to the save was lost").toBe(1);

  await page.getByLabel("Title").fill(`${a.title} today`);
  await create.click();
  const toast = page.getByText(
    "Your first try did go through. What you changed after it wasn't saved.",
  );
  await expect(toast).toBeVisible();
  await expect(page.getByText("Saved.", { exact: true })).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/tasks\/new/);
  await page.clock.runFor("01:00");
  await expect(toast).toBeVisible();

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]+\/edit/);
  await expect(page.getByLabel("Title")).toHaveValue(a.title);
});

const selected = (page: Page, tab: RegExp) =>
  MAIN(page).getByRole("tab", { name: tab, selected: true });

/** A task for a new member that the member has already ticked off. */
async function doneTask(page: Page, context: Parameters<typeof signIn>[0]) {
  const a = await newAudience();
  await signIn(context, SEEDED.exec);
  await createTask(page, a.title, a.type.name);
  const taskId = (
    await getDb().$client.query<{ id: string }>(
      "select id from tasks where title = $1",
      [a.title],
    )
  ).rows[0]!.id;
  await getDb().$client.query(
    "insert into task_completions (task_id, member_id) values ($1, $2)",
    [taskId, a.member.id],
  );
  return { ...a, taskId };
}

test("Confirm choosing Done on Tasks puts ?tab=done in the address and a refresh opens Done, and ?tab=closed opens Closed", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const a = await doneTask(page, context);
  const memberContext = await browser.newContext(testInfo.project.use);
  try {
    const mp = await memberContext.newPage();
    await signIn(memberContext, a.member.email);
    await mp.goto("/tasks");
    await expect(selected(mp, /^To do/)).toBeVisible();
    await MAIN(mp).getByRole("tab", { name: /^Done/ }).click();
    await expect(mp).toHaveURL(/\/tasks\?(.*&)?tab=done(&|$)/);
    await mp.reload();
    await expect(selected(mp, /^Done/)).toBeVisible();
    await expect(MAIN(mp).getByText(a.title)).toBeVisible();
    await shot(mp, testInfo, "tasks-done-after-refresh");

    await mp.goto("/tasks?tab=closed");
    await expect(selected(mp, /^Closed/)).toBeVisible();
    await mp.goto("/tasks?tab=nonsense");
    await expect(selected(mp, /^To do/)).toBeVisible();
  } finally {
    await memberContext.close();
  }
});

test("Confirm a shared link to a task in the panel opens the tab holding that task", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const a = await doneTask(page, context);
  const memberContext = await browser.newContext(testInfo.project.use);
  try {
    const mp = await memberContext.newPage();
    await signIn(memberContext, a.member.email);
    await mp.goto(`/tasks?task=${a.taskId}`);
    if ((mp.viewportSize()?.width ?? 0) >= 768) {
      // The panel is a modal over the list, so the list behind it is hidden
      // from the accessibility tree but still holds the selected tab.
      await expect(
        mp.locator("main").getByRole("tab", {
          name: /^Done/,
          selected: true,
          includeHidden: true,
        }),
      ).toBeAttached();
    } else {
      // Phones open the task's own page instead of a panel.
      await expect(mp).toHaveURL(new RegExp(`/tasks/[^?]*${a.taskId}`));
    }
    await shot(mp, testInfo, "tasks-shared-link-tab");
  } finally {
    await memberContext.close();
  }
});
