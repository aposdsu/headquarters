import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";
import { INVITATIONS, makeInviter, tag } from "./invitations-helpers";

// With the invitations switch off (second server, port 3101) the invitation
// list answers not found, and no menu entry or link points to it, not even
// the Membership entry. The actions refusing is in invitations.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the invitation list answers not found while the invitations switch is off, for an admin and for an officer who can invite", async ({
  context,
  page,
}) => {
  const officer = await makeInviter(`Inviter${tag()}`);
  for (const email of [SEEDED.admin, officer.email]) {
    await context.clearCookies();
    await signIn(context, email);
    const res = await page.goto(INVITATIONS);
    expect(res?.status(), email).toBe(404);
    await expect(
      page.getByRole("button", { name: "Invite someone" }),
    ).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /^Invitations/ })).toHaveCount(
      0,
    );
  }
});

test("Confirm no menu entry or link points to the invitation list while the invitations switch is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of ["/", "/events", "/settings"]) {
    await page.goto(path);
    const menu = await openMenu(page);
    await expect(
      menu.getByRole("link", { name: "Membership", exact: true }),
    ).toHaveCount(0);
    const hrefs = await page
      .getByRole("link")
      .or(menu.getByRole("link"))
      .evaluateAll((as) =>
        as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
      );
    for (const href of hrefs) {
      expect(href, `${path} links to ${href}`).not.toMatch(
        /^\/members\/invitations(\/|$)/,
      );
    }
  }
});
