import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getDb } from "../../server/db/index.ts";
import { requirements } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { execMemberId } from "./events-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
} from "./shell-helpers";
import {
  makeFormTask,
  makeOfficer,
  newAudience,
  readQuestions,
} from "./task-forms-helpers";

// A form that has saved can be used again when it's opened through the page's
// own links, with nothing loaded afresh in between.
//
// Each test makes its own records, so parallel tests share nothing.
needsDatabase();

const tag = () => randomUUID().slice(0, 8);
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const link = (page: Page, name: string) =>
  page.getByRole("link", { name, exact: true });
/** The way back to the parent: in the page on desktop, in the app bar on phones. */
const wayBack = (page: Page, parent: string) =>
  page
    .getByRole(isPhone(page) ? "banner" : "main")
    .getByRole("link", { name: parent, exact: true })
    .first();

const requirementName = async (id: string) =>
  (await getDb().select().from(requirements).where(eq(requirements.id, id)))[0]!
    .name;

test("Confirm Edit requirement saves again after a save with nothing changed", async ({
  context,
  page,
}) => {
  const made = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name: `Again ${tag()}`, kind: "hours" },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const id = made.data.id as string;
  const renamed = `Renamed ${tag()}`;

  await signIn(context, SEEDED.exec);
  await page.goto(`/requirements/${id}`);
  await click(link(page, "Edit"));
  await click(button(page, "Save changes"));
  await expect(page).toHaveURL(new RegExp(`/requirements/${id}$`));

  await click(link(page, "Edit"));
  await expect(button(page, "Save changes")).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill(renamed);
  await click(button(page, "Save changes"));
  await expect.poll(() => requirementName(id)).toBe(renamed);
});

test("Confirm New requirement opens empty after creating one, and creating again makes a second requirement", async ({
  context,
  page,
}) => {
  const names = [`One ${tag()}`, `Two ${tag()}`];
  const name = page.getByLabel("Name", { exact: true });
  const stored = async () =>
    (
      await getDb()
        .select({ name: requirements.name })
        .from(requirements)
        .where(inArray(requirements.name, names))
    )
      .map((r) => r.name)
      .sort();
  /** Fills New requirement, creates it and waits for its own page. */
  const create = async (value: string) => {
    await name.fill(value);
    const kind = page.getByLabel("How it's counted", { exact: true });
    if ((await kind.evaluate((el) => el.tagName)) === "SELECT") {
      await kind.selectOption({ label: "Hours and minutes" });
    } else {
      await click(kind);
      await click(page.getByRole("option", { name: /^Hours and minutes/ }));
    }
    await click(button(page, "Create requirement"));
    await expect(page).toHaveURL(/\/requirements\/[0-9a-f-]{36}$/);
  };

  await signIn(context, SEEDED.exec);
  await page.goto("/requirements");
  await click(control(page, "New requirement").first());
  await create(names[0]!);

  await click(wayBack(page, "Manage requirements"));
  await expect(page).toHaveURL(/\/requirements$/);
  await click(control(page, "New requirement").first());
  await expect(page).toHaveURL(/\/requirements\/new$/);
  await expect(name).toHaveValue("");
  await expect(button(page, "Create requirement")).toBeVisible();
  await create(names[1]!);
  await expect.poll(stored).toEqual([...names].sort());
});

test("Confirm a task's Edit form saves again after a save with nothing changed", async ({
  context,
  page,
}) => {
  const officer = await makeOfficer();
  const { member } = await newAudience();
  const task = await makeFormTask({
    officer,
    members: [member],
    questions: [{ kind: "short", label: "Full name" }],
  });
  const labels = async () => (await readQuestions(task.id)).map((q) => q.label);

  await signIn(context, officer.email);
  await page.goto(`/tasks/${task.id}`);
  await click(link(page, "Edit form"));
  await click(button(page, "Save form"));
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.id}$`));

  await click(link(page, "Edit form"));
  await expect(button(page, "Save form")).toBeVisible();
  await click(page.getByRole("button", { name: /^1\. Full name/ }));
  await page
    .getByRole("textbox", { name: "Question", exact: true })
    .fill("Legal name");
  await click(button(page, "Save form"));
  await expect.poll(labels).toEqual(["Legal name"]);
});
