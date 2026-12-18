import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With every feature switch off (second server) nothing in the menu links to
// guests. The guests have no page of their own, and the second server switches
// off events too, so the event page doesn't exist there: neither server can show
// it with only the guests switch off. The actions refusing with only the guests
// switch off are in guests.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm no menu entry or link points to guests", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  const menu = await openMenu(page);
  await expect(
    page
      .getByRole("link", { name: /guests/i })
      .or(menu.getByRole("link", { name: /guests/i })),
  ).toHaveCount(0);
});
