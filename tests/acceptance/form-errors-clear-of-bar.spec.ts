import { signIn } from "../support/auth";
import { test } from "../support/test";
import {
  expectRefusedKindClear,
  expectWrongAmountClear,
  expectWrongPriceClear,
} from "./form-errors-helpers";
import { grantOnly } from "./invitations-helpers";
import { makeMember, tag } from "./roster-helpers";
import { SEEDED, isPhone, needsDatabase } from "./shell-helpers";

// On a 390px phone, a wrong field and its error are clear of the form's bar of
// actions once saving has put focus there. Twice the text size is in
// large-text.spec.ts.

needsDatabase();

test.beforeEach(async ({ page }) => {
  test.skip(!isPhone(page), "Phone rules");
  await page.setViewportSize({ width: 390, height: 844 });
});

test("Confirm a wrong required amount just above the save bar is shown with its error clear of the bar", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await expectWrongAmountClear(page);
});

test("Confirm a change of counting refused from the end of a requirement shows the field and its error clear of the bar", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await expectRefusedKindClear(page);
});

test("Confirm a wrong price in a store item's last size is shown with its error clear of the bar", async ({
  context,
  page,
}) => {
  const manager = await makeMember({ lastName: `Shop${tag()}`, signIn: true });
  await grantOnly(manager.id, "manage-the-store");
  await signIn(context, manager.email);
  await expectWrongPriceClear(page);
});
