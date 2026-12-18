import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With every feature switch off (second server, port 3101) Home has nothing to
// customize: no Customize button on any width, whoever signs in. Saving the
// order refusing while only the home-page switch is off for a member is in
// home-blocks.test.ts, since both servers force every switch to one state.

needsDatabase();
test.use({ baseURL: offURL });

for (const [who, email] of [
  ["an alumnus with no grants", SEEDED.plain],
  ["the president", SEEDED.exec],
  ["an admin", SEEDED.admin],
] as const) {
  test(`Confirm Home has no Customize button for ${who} while the home-page switch is off`, async ({
    context,
    page,
  }) => {
    await signIn(context, email);
    await page.goto("/");
    await expect(page.getByRole("main")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Customize", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Customize home" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: "Customize home" }),
    ).toHaveCount(0);
  });
}
