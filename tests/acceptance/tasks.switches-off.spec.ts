import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With every feature switch off (second server) the task pages answer not
// found, and no menu entry or link points to them. The actions refusing is in
// tasks.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

const ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";

test("Confirm the task form and task pages answer not found while the tasks switch is off, even for the executive board", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  for (const path of [
    "/tasks/new",
    `/tasks/${ID}`,
    `/tasks/${ID}/edit`,
    `/tasks/${ID}/members`,
  ]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
    expect(await response.text(), path).not.toContain("Create task");
  }
});

test("Confirm no menu entry, New task button or task link is on screen while the tasks switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("heading", { name: "My tasks" })).toHaveCount(0);
  const menu = await openMenu(page);
  await expect(menu.getByRole("link", { name: /^Tasks/ })).toHaveCount(0);
  const hrefs = await page
    .getByRole("link")
    .or(menu.getByRole("link"))
    .evaluateAll((as) =>
      as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
    );
  for (const href of hrefs)
    expect(href, `links to ${href}`).not.toMatch(/^\/tasks\/.+/);
  await page.goto("/requirements");
  await expect(page.getByRole("link", { name: "New task" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New task" })).toHaveCount(0);
});
