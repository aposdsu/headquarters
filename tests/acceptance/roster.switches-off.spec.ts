import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With the roster switch off (second server, port 3101) every page
// under /members answers not found, and no menu entry or link points to it.
// The actions refusing is in member-names-and-actions.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

// Seeded members (server/db/seed.ts): Avery and Sam.
const AVERY = "00000000-0000-4000-8000-000000000001";
const SAM = "00000000-0000-4000-8000-000000000003";

test("Confirm the Members, profile, Edit profile, Add member and officer table addresses answer not found while the roster is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of [
    "/members",
    `/members/${AVERY}`,
    `/members/${SAM}`,
    `/members/${AVERY}/edit`,
    "/members/new",
    "/members/manage",
  ]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(
      page.getByRole("button", { name: "View profile" }),
    ).toHaveCount(0);
  }
});

test("Confirm no menu entry or link points to Members while the roster is off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of ["/", "/events", "/settings"]) {
    await page.goto(path);
    const menu = await openMenu(page);
    await expect(
      menu.getByRole("link", { name: "Members", exact: true }),
    ).toHaveCount(0);
    const hrefs = await page
      .getByRole("link")
      .or(menu.getByRole("link"))
      .evaluateAll((as) =>
        as.map((a) => new URL((a as HTMLAnchorElement).href).pathname),
      );
    for (const href of hrefs) {
      expect(href, `${path} links to ${href}`).not.toMatch(/^\/members(\/|$)/);
    }
  }
});
