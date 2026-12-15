import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";
import { makeInviter, tag } from "./invitations-helpers";
import { IMPORT } from "./people-import-helpers";

// With the invitations switch off (second server, port 3101) the import page
// answers not found, like the invitation list, and nothing links to it. The
// import actions refusing is in people-import.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the import page answers not found while the invitations switch is off, for an admin and for an officer who can invite", async ({
  context,
  page,
}) => {
  const officer = await makeInviter(`Importer${tag()}`);
  for (const email of [SEEDED.admin, officer.email]) {
    await context.clearCookies();
    await signIn(context, email);
    const res = await page.goto(IMPORT);
    expect(res?.status(), email).toBe(404);
    await expect(page.getByLabel("Choose a file")).toHaveCount(0);
    await expect(page.getByText(/Step \d of 4/)).toHaveCount(0);
  }
});

test("Confirm no menu entry or link points to the import page while the invitations switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of ["/", "/events", "/settings"]) {
    await page.goto(path);
    const menu = await openMenu(page);
    const hrefs = await page
      .getByRole("link")
      .or(menu.getByRole("link"))
      .evaluateAll((as) =>
        as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
      );
    for (const href of hrefs) {
      expect(href, `${path} links to ${href}`).not.toMatch(
        /^\/members\/import(\/|$)/,
      );
    }
    await expect(
      page
        .getByRole("link", { name: /^Import$/ })
        .or(page.getByRole("button", { name: /^Import$/ })),
    ).toHaveCount(0);
  }
});
