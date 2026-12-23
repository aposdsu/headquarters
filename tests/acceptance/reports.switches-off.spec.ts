import { signIn } from "../support/auth";
import { offURL } from "../support/ports";
import { expect, test } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With the reports switch off (second server) every page under /reports answers
// not found, and no menu entry or link points to it. The actions refusing is in
// reports.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the Reports addresses answer not found and no menu entry or link points to them while Reports is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of [
    "/reports",
    "/reports/member-details",
    "/reports/profiles",
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
  for (const path of ["/", "/events", "/settings"]) {
    await page.goto(path);
    const menu = await openMenu(page);
    await expect(
      menu.getByRole("link", { name: "Reports", exact: true }),
    ).toHaveCount(0);
    const hrefs = await page
      .getByRole("link")
      .or(menu.getByRole("link"))
      .evaluateAll((as) =>
        as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
      );
    for (const href of hrefs) {
      expect(href, `${path} links to ${href}`).not.toMatch(/^\/reports(\/|$)/);
    }
  }
});

test("Confirm Member progress answers not found for any term while Reports is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of [
    "/reports/progress",
    "/reports/progress?term=fall-2026",
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
});
