import { expect } from "../support/test";
import { shot } from "./shell-helpers";
import { asSystemAdmin, test, withoutAdmins } from "./system-page-helpers";

// Admins in a new copy of the app, where nobody holds the admin role yet. The
// role is chapter-wide, so this runs apart from every spec that reads it.

test("Confirm Admins with no admin yet says No admins yet, has no Add an admin in its header and none of the boxes below, and offers nothing that sends an invitation", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(60_000);
  await withoutAdmins(() =>
    asSystemAdmin(page, async () => {
      await page.goto("/system/admins");
      const main = page.getByRole("main");
      await expect(
        main.getByRole("heading", { level: 1, name: "Admins" }),
      ).toBeVisible();
      await expect(
        main.getByText("No admins yet", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Add an admin" }),
      ).toHaveCount(0);
      for (const title of [
        "Who else can see the System page",
        "Who else can change feature switches",
        "Others who can change permissions",
      ])
        await expect(
          page.getByRole("heading", { level: 2, name: title }),
        ).toHaveCount(0);
      // Sending an invitation to the first admin isn't built here: nothing in
      // the empty state may look as if it does.
      await expect(main.getByRole("button", { name: /invit/i })).toHaveCount(0);
      await expect(main.getByRole("link", { name: /invit/i })).toHaveCount(0);
      await shot(page, testInfo, "admins-empty");
    }),
  );
});
