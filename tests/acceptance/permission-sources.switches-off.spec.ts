import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { makeMember, tag } from "./roster-helpers";
import { click, control, isPhone, needsDatabase } from "./shell-helpers";

// With the switches off (second server) a person's permissions page answers not
// found, even their own. So does their profile, where the way to that page
// would be, and the account menu doesn't offer one.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm a permissions page and the profile answer not found with the switches off, and the account menu points to no permissions page", async ({
  context,
  page,
}) => {
  const person = await makeMember({ lastName: `Off${tag()}`, signIn: true });
  await signIn(context, person.email);
  for (const path of [`/members/${person.id}/permissions`, "/profile"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }

  await page.goto("/");
  const name = isPhone(page)
    ? new RegExp(`account|${person.lastName}`, "i")
    : new RegExp(person.lastName);
  await click(control(page, name).first());
  const menu = page.getByRole("menu");
  // The menu is the real one, so a missing entry means something.
  await expect(menu.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
  await expect(menu.getByText(/permissions/i)).toHaveCount(0);
  await expect(menu.locator('a[href*="permissions"]')).toHaveCount(0);
});
