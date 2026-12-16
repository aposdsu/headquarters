import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { grantOnly } from "./invitations-helpers";
import { grantRoster, makeMember, tag } from "./roster-helpers";
import { click, needsDatabase } from "./shell-helpers";

// With the remove-members switch off (second server, which has every switch
// off), no menu entry or link offers removing or restoring a member. The roster
// switch is off on that server too, so a member's profile answers not found;
// the actions answering not found is in remove-members.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm no menu entry, tab or link offers Remove from chapter or Restore while the remove-members switch is off, for an officer who has the permission", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeMember({ lastName: `Off${t}`, signIn: true });
  await grantOnly(officer.id, "remove-members");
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
      page.getByRole("menuitem", { name: /Remove from chapter/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Remove from chapter|Restore…/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /Remove from chapter|Removed/ }),
    ).toHaveCount(0);
    await expect(page.getByRole("tab", { name: /^Removed/ })).toHaveCount(0);
  }
});
