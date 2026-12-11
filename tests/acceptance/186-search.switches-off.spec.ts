import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase } from "./37-shell-helpers";
import { choice, openSearch } from "./186-search-helpers";

// Ticket 186: Announcements and Blog posts are choices only while their
// features (`announcements`, `blog`) are on. With every switch off (second
// server, port 3101) neither shows, and the four default choices still do.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the Announcements and Blog posts choices don't show while their features are off", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await openSearch(page);
  await expect(choice(page, "Members")).toBeVisible();
  await expect(choice(page, "Announcements")).toHaveCount(0);
  await expect(choice(page, "Blog posts")).toHaveCount(0);
});
