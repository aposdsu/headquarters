import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With every feature switch off (second server) the form editor and the form
// members fill in answer not found, and no menu entry or link points to them.
// The actions refusing is in task-forms.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

const ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";

test("Confirm the form editor and the form to fill in answer not found while the form-builder switch is off, even for the executive board", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  for (const path of [`/tasks/${ID}/form`, `/tasks/${ID}/answer`]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
    const text = await response.text();
    expect(text, path).not.toContain("Save form");
    expect(text, path).not.toContain("Send answers");
  }
});

test("Confirm no menu entry or link points to a task's form while the form-builder switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  for (const path of ["/", "/tasks"]) {
    await page.goto(path);
    await expect(page.getByRole("main")).toBeVisible();
    // With requirements and tasks off, /tasks isn't found and the page has no
    // shell, so only the home page has a menu to open.
    const menu = path === "/" ? await openMenu(page) : page.locator("body");
    const hrefs = await page
      .getByRole("link")
      .or(menu.getByRole("link"))
      .evaluateAll((as) =>
        as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
      );
    for (const href of hrefs) {
      expect(href, `${path} links to ${href}`).not.toMatch(
        /^\/tasks\/[^/]+\/(form|answer)/,
      );
    }
    await expect(
      page.getByRole("link", { name: "Fill in the form" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Fill in the form" }),
    ).toHaveCount(0);
  }
});
