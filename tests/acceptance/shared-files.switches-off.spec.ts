import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";

// With every feature switch off (second server, port 3101) the Shared files
// pages answer not found, even for the executive board, and no menu entry or
// link points to them, including a link to a file's preview. The actions
// refusing is in shared-files.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the Shared files and Manage shared files pages answer not found while the shared files switch is off, even for the executive board", async ({
  context,
}) => {
  await signIn(context, SEEDED.exec);
  for (const path of [
    "/files",
    "/files/manage",
    "/files/rush-week",
    "/files/manage/rush-week",
    "/files?file=rush-week",
    "/files/manage?file=rush-week",
  ]) {
    const response = await context.request.get(path);
    expect(response.status(), path).toBe(404);
  }
});

test("Confirm no menu entry or link points to Shared files or Manage shared files while the switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const menu = await openMenu(page);
  const hrefs = await page
    .getByRole("link")
    .or(menu.getByRole("link"))
    .evaluateAll((as) =>
      as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
    );
  for (const href of hrefs)
    expect(href, `a link points to ${href}`).not.toMatch(/^\/files(\/|$)/);
  await expect(
    page.getByRole("link", { name: "Shared files", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Manage shared files", exact: true }),
  ).toHaveCount(0);
});

test("Confirm the system admin's upload settings don't mention shared file uploads while the shared files switch is off", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await asSystemAdmin(page, async () => {
    await page.goto("/system/settings/uploads");
    await expect(
      page.getByRole("button", { name: "Save changes" }),
    ).toBeVisible();
    await expect(page.getByText("Shared file uploads")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Choose folder…" }),
    ).toHaveCount(0);
  });
});
