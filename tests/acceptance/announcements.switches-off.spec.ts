import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// The pages: with every feature switch off (second server, port 3101) the
// announcement pages answer not found and no menu entry, home block or link
// points to them. The actions refusing is in announcements.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm Announcements and Manage announcements answer not found while the announcements switch is off, even for the executive board and the admins", async ({
  context,
}) => {
  for (const email of [SEEDED.exec, SEEDED.admin]) {
    await context.clearCookies();
    await signIn(context, email);
    for (const path of ["/announcements", "/announcements/manage"]) {
      const response = await context.request.get(path);
      expect(response.status(), `${email} ${path}`).toBe(404);
      expect(await response.text(), path).not.toContain("New announcement");
    }
  }
});

test("Confirm no menu entry, home block or link points to announcements while the switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Announcements" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "See all announcements" }),
  ).toHaveCount(0);
  const menu = await openMenu(page);
  await expect(
    menu.getByRole("link", { name: "Announcements", exact: true }),
  ).toHaveCount(0);
  await expect(
    menu.getByRole("link", { name: "Manage announcements" }),
  ).toHaveCount(0);
  const hrefs = await page
    .getByRole("link")
    .or(menu.getByRole("link"))
    .evaluateAll((as) =>
      as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
    );
  for (const href of hrefs)
    expect(href, `home links to ${href}`).not.toMatch(/^\/announcements/);
});
