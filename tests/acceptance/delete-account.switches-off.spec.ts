import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { grantOnly } from "./invitations-helpers";
import { grantRoster, makeMember, tag } from "./roster-helpers";
import { click, needsDatabase } from "./shell-helpers";

// With the remove-members switch off (second server, which has every switch
// off), nothing offers deleting an account, even to an officer who has the
// permission. The action answering not found is in delete-account.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm no menu entry or button offers Delete account while the remove-members switch is off, for an officer who has the permission", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeMember({ lastName: `Off${t}`, signIn: true });
  await grantOnly(officer.id, "delete-an-account");
  await grantRoster(officer.id);
  const target = await makeMember({ lastName: `Target${t}`, signIn: true });

  await signIn(context, officer.email);
  for (const path of [
    `/members/${target.id}`,
    "/members",
    "/members/manage",
    "/",
    "/settings",
  ]) {
    await page.goto(path);
    const more = page.getByRole("button", { name: /^More (actions|for )/ });
    if (await more.count()) await click(more.first());
    await expect(
      page.getByRole("menuitem", { name: /Delete account/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Delete account/ }),
    ).toHaveCount(0);
  }
});
