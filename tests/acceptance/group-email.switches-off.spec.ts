import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// The pages: with every feature switch off (second server, port 3101) the
// Group email pages answer not found and no menu entry or link points to them.
// The actions refusing is in group-email.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm Group email and its pages answer not found while the group-email switch is off, even for the executive board and the admins", async ({
  context,
}) => {
  for (const email of [SEEDED.exec, SEEDED.admin]) {
    await context.clearCookies();
    await signIn(context, email);
    for (const path of ["/group-email", "/group-email/new"]) {
      const response = await context.request.get(path);
      expect(response.status(), `${email} ${path}`).toBe(404);
      expect(await response.text(), path).not.toContain("New email");
    }
  }
});

test("Confirm no menu entry or link points to Group email while the switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(
    menu.getByRole("link", { name: "Group email", exact: true }),
  ).toHaveCount(0);
  const hrefs = await page
    .getByRole("link")
    .or(menu.getByRole("link"))
    .evaluateAll((as) =>
      as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
    );
  for (const href of hrefs)
    expect(href, `a link to ${href}`).not.toMatch(/^\/group-email/);
});
