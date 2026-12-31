import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { taskAudiences, tasks } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { back } from "./discard-helpers";
import { THIS_TERM, makeAccountType, makeMember, tag } from "./roster-helpers";
import { needsDatabase } from "./shell-helpers";

// A task row on Requirements (/tasks) opens the task's page in a details panel
// from the right on tablet and desktop, and the full page on phones. Each test
// makes its own account type, member and three tasks with unique titles, so the
// list holds exactly those rows.

needsDatabase();

const MAIN = (page: Page) => page.getByRole("main");
const DIALOG = (page: Page) => page.getByRole("dialog");

function inDays(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

async function memberWithTasks(count = 3) {
  const t = tag();
  const type = await makeAccountType(`Panel type ${t}`);
  const member = await makeMember({
    lastName: `Paneler${t}`,
    signIn: true,
    typeId: type.id,
  });
  const db = getDb();
  const made: { id: string; title: string }[] = [];
  for (let i = 0; i < count; i++) {
    const title = `Return the form ${i} ${t}`;
    const [row] = await db
      .insert(tasks)
      .values({ title, termId: THIS_TERM, dueOn: inDays(3 + i), how: "tick" })
      .returning({ id: tasks.id });
    await db
      .insert(taskAudiences)
      .values({ taskId: row!.id, accountTypeId: type.id });
    made.push({ id: row!.id, title });
  }
  return { t, member, made };
}

/** The made tasks in the order the list shows them, with each row's link. */
async function listed(page: Page, made: { id: string; title: string }[]) {
  const rows: { id: string; title: string; link: Locator }[] = [];
  for (const m of made) {
    rows.push({
      ...m,
      link: MAIN(page).getByRole("link", { name: new RegExp(m.title) }),
    });
  }
  const tops = await Promise.all(
    rows.map(async (r) => (await r.link.boundingBox())!.y),
  );
  return rows
    .map((r, i) => ({ r, y: tops[i]! }))
    .sort((a, b) => a.y - b.y)
    .map((x) => x.r);
}

const position = (page: Page, of: number, n: number) =>
  DIALOG(page).getByText(`${n} of ${of}`, { exact: true });

test.describe("details panel on Tasks", { tag: "@desktop" }, () => {
  test("Confirm clicking a task row opens its page in a panel beside the list, with the title, due line, Open full page, position, Previous, Next and Close", async ({
    context,
    page,
  }) => {
    const w = await memberWithTasks();
    await signIn(context, w.member.email);
    await page.goto("/tasks");
    const rows = await listed(page, w.made);
    await rows[0]!.link.click();

    await expect(page).toHaveURL(
      new RegExp(`/tasks\\?(.*&)?task=${rows[0]!.id}`),
    );
    const panel = DIALOG(page);
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole("heading", { name: rows[0]!.title }),
    ).toBeVisible();
    await expect(panel.getByText(/^Due \w{3}, \w{3} \d+$/)).toBeVisible();
    await expect(
      panel.getByRole("link", { name: "Open full page" }),
    ).toHaveAttribute("href", `/tasks/${rows[0]!.id}`);
    await expect(position(page, 3, 1)).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "Previous" }),
    ).toBeDisabled();
    await expect(panel.getByRole("button", { name: "Next" })).toBeEnabled();
    await expect(panel.getByRole("button", { name: "Close" })).toBeVisible();
    // The list is still the page underneath.
    await expect(
      page.getByRole("heading", {
        name: "Tasks",
        level: 2,
        includeHidden: true,
      }),
    ).toBeAttached();
  });

  test("Confirm Next and Previous move the panel through the rows, change the address and keep focus on the button pressed", async ({
    context,
    page,
  }) => {
    const w = await memberWithTasks();
    await signIn(context, w.member.email);
    await page.goto("/tasks");
    const rows = await listed(page, w.made);
    await rows[0]!.link.click();
    const panel = DIALOG(page);
    await expect(position(page, 3, 1)).toBeVisible();

    const next = panel.getByRole("button", { name: "Next" });
    await next.click();
    await expect(position(page, 3, 2)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`task=${rows[1]!.id}`));
    await expect(
      panel.getByRole("heading", { name: rows[1]!.title }),
    ).toBeVisible();
    await expect(next).toBeFocused();

    const previous = panel.getByRole("button", { name: "Previous" });
    await expect(previous).toBeEnabled();
    await previous.click();
    await expect(position(page, 3, 1)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`task=${rows[0]!.id}`));
    await expect(
      panel.getByRole("heading", { name: rows[0]!.title }),
    ).toBeVisible();
    await expect(previous).toBeFocused();
  });

  for (const how of ["Escape", "Close", "Back"] as const) {
    test(`Confirm ${how} closes the task panel, drops the row from the address and returns focus to the row that opened it`, async ({
      context,
      page,
    }) => {
      const w = await memberWithTasks();
      await signIn(context, w.member.email);
      await page.goto("/tasks");
      const rows = await listed(page, w.made);
      await rows[1]!.link.click();
      await expect(DIALOG(page)).toBeVisible();
      await expect(page).toHaveURL(/task=/);

      if (how === "Escape") await page.keyboard.press("Escape");
      else if (how === "Close")
        await DIALOG(page).getByRole("button", { name: "Close" }).click();
      else await back(page);

      await expect(DIALOG(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/tasks$/);
      await expect(rows[1]!.link).toBeFocused();
    });
  }

  test("Confirm a shared link to a task on the list opens the panel straight away", async ({
    context,
    page,
  }) => {
    const w = await memberWithTasks();
    await signIn(context, w.member.email);
    const target = w.made[2]!;
    await page.goto(`/tasks?task=${target.id}`);
    const panel = DIALOG(page);
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole("heading", { name: target.title }),
    ).toBeVisible();
    await expect(
      panel.getByRole("link", { name: "Open full page" }),
    ).toHaveAttribute("href", `/tasks/${target.id}`);
  });

  test("Confirm a link to a task meant for another member opens no panel and the list shows as usual", async ({
    context,
    page,
  }) => {
    const mine = await memberWithTasks();
    const theirs = await memberWithTasks(1);
    await signIn(context, mine.member.email);
    await page.goto(`/tasks?task=${theirs.made[0]!.id}`);
    await expect(
      MAIN(page).getByRole("link", { name: new RegExp(mine.made[0]!.title) }),
    ).toBeVisible();
    await expect(DIALOG(page)).toHaveCount(0);
    await expect(page.getByText(theirs.made[0]!.title)).toHaveCount(0);
  });

  test("Confirm Mark as done sits in the panel's footer, marks the task done with a toast and then reads Mark as not done", async ({
    context,
    page,
  }) => {
    const w = await memberWithTasks();
    await signIn(context, w.member.email);
    await page.goto("/tasks");
    const rows = await listed(page, w.made);
    await rows[0]!.link.click();
    const panel = DIALOG(page);
    await panel.getByRole("button", { name: "Mark as done" }).click();
    await expect(page.getByText("Marked done.")).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "Mark as not done" }),
    ).toBeVisible();
    await expect(DIALOG(page)).toBeVisible();
  });
});

test("Confirm on a phone a task row opens the task's full page with no panel", async ({
  context,
  page,
}) => {
  const w = await memberWithTasks();
  await signIn(context, w.member.email);
  await page.goto("/tasks");
  const target = w.made[0]!;
  await MAIN(page)
    .getByRole("link", { name: new RegExp(target.title) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${target.id}$`));
  await expect(
    page.getByRole("heading", { name: target.title, level: 1 }),
  ).toBeVisible();
  await expect(DIALOG(page)).toHaveCount(0);
});

test("Confirm on a phone a shared link to a task on the list lands on the task's full page with no dialog", async ({
  context,
  page,
}) => {
  const w = await memberWithTasks();
  await signIn(context, w.member.email);
  const target = w.made[0]!;
  await page.goto(`/tasks?task=${target.id}`);
  await expect(page).toHaveURL(new RegExp(`/tasks/${target.id}$`));
  await expect(
    page.getByRole("heading", { name: target.title, level: 1 }),
  ).toBeVisible();
  await expect(DIALOG(page)).toHaveCount(0);
});
