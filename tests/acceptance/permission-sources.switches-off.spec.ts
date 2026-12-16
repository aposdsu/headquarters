import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { makeMember, main, tag } from "./roster-helpers";
import { click, control, isPhone, needsDatabase } from "./shell-helpers";

// With the roles-and-grants switch off (second server) a person's permissions
// page answers not found, even their own, and nothing points to it.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm a permissions page answers not found while roles-and-grants is off, and neither the account menu nor the profile points to it", async ({
  context,
  page,
}) => {
  const person = await makeMember({ lastName: `Off${tag()}`, signIn: true });
  await signIn(context, person.email);
  const res = await page.goto(`/members/${person.id}/permissions`);
  expect(res?.status()).toBe(404);

  await page.goto("/");
  const name = isPhone(page)
    ? new RegExp(`account|${person.lastName}`, "i")
    : new RegExp(person.lastName);
  await click(control(page, name).first());
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByText("Your permissions")).toHaveCount(0);

  await page.goto(`/members/${person.id}`);
  await expect(
    main(page).getByRole("link", { name: "Permissions", exact: true }),
  ).toHaveCount(0);
});
