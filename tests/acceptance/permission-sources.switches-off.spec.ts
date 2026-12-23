import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { makeMember, main, tag } from "./roster-helpers";
import { needsDatabase } from "./shell-helpers";

// With the roles-and-grants switch off (second server) a person's permissions
// page answers not found, even their own, and their profile has no row for it.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm a permissions page answers not found while roles-and-grants is off, and the profile has no Permissions row", async ({
  context,
  page,
}) => {
  const person = await makeMember({ lastName: `Off${tag()}`, signIn: true });
  await signIn(context, person.email);
  const res = await page.goto(`/members/${person.id}/permissions`);
  expect(res?.status()).toBe(404);

  await page.goto("/profile");
  // The profile itself is there, so a missing row means something.
  await expect(main(page).getByText(person.lastName).first()).toBeVisible();
  await expect(
    main(page).getByRole("link", { name: "Permissions", exact: true }),
  ).toHaveCount(0);
});
