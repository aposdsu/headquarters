import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, click, needsDatabase, openMenu } from "./shell-helpers";
import { makeAudienceEvent } from "./events-helpers";

// With every feature switch off (second server) the event page has no Add
// guests and nothing on the pages links to guests. The guests have no page of
// their own, so the actions refusing with only the guests switch off is in
// guests.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm no event page offers Add guests or a guest menu while the guests switch is off, even for the executive board", async ({
  context,
  page,
}) => {
  const id = await makeAudienceEvent({ title: `Off guests ${Date.now()}` });
  await signIn(context, SEEDED.exec);
  await page.goto(`/events/${id}`);
  await expect(page.getByRole("button", { name: "Add guests" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add guests" })).toHaveCount(0);
  // A closed menu has no items, so the menu checks below only mean something
  // once More actions is open and its other items are showing.
  await click(
    page
      .getByRole("button", { name: "More actions" })
      .filter({ visible: true })
      .first(),
  );
  await expect(
    page.getByRole("menuitem", { name: "Cancel event…" }),
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Add guests" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("menuitemradio")).toHaveCount(0);
});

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
