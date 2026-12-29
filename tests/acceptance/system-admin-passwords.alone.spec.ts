import { ne } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { systemAdmins } from "../../server/db/schema.ts";
import { expect } from "../support/test";
import { isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  SYSTEM_ADMINS,
  makeAdminWithPassword,
  rowFor,
  test,
} from "./system-admin-passwords-helpers";
import { removeSystemAdminRow, signInSystemAdmin } from "./system-page-helpers";

// How many system admins there are is shared by the whole database, so a test
// about being the only one runs apart from the rest, after clearing away what
// others left, and makes its own.

needsDatabase();
test.use({ everyTestNeedsEmail: true });

test("Confirm the only system admin who can sign in sees their row marked You with no menu, no Reset or Remove anywhere, and a line saying to add another", async ({
  page,
  context,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  const me = await makeAdminWithPassword();
  try {
    // Leftovers of other tests are not this test's business: it needs to be alone.
    await getDb().delete(systemAdmins).where(ne(systemAdmins.id, me.id));
    await signInSystemAdmin(context, me.email);
    await page.goto(SYSTEM_ADMINS);

    const mine = rowFor(page, me.email).first();
    await expect(mine).toContainText("You");
    await expect(mine.getByRole("button")).toHaveCount(0);
    await expect(
      page.getByText(
        "You're the only system admin. If you lose your phone and backup codes, nobody can let you back in. Add another.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /^More for / })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole("menuitem", { name: /Remove|Reset/ }),
    ).toHaveCount(0);
    await shot(page, testInfo, "only-system-admin");
  } finally {
    await removeSystemAdminRow(me.id);
  }
});
