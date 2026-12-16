import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With every switch off (second server), neither place the graduation order
// lives in is there: Account types and the officer table. The actions refusing
// with only "graduation-order" off is in graduation.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the graduation order and Graduate… are nowhere while the switches are off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of ["/settings/chapter/account-types", "/members/manage"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }
  for (const path of ["/", "/settings"]) {
    await page.goto(path);
    await expect(page.getByText(/graduat(e…|ion order)/i)).toHaveCount(0);
  }
});
