// What Manage announcements shows with nothing waiting to post. Every poster's
// page lists everyone's scheduled announcements, so this empties the list for
// the whole database and puts nothing back, which is why it runs apart from the
// other specs, after them. Each of those makes its own announcements.
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makePoster, tab } from "./announcements-helpers";
import { query } from "./officer-table-helpers";
import {
  click,
  needsDatabase,
  requireLocalDatabase,
  shot,
} from "./shell-helpers";

needsDatabase();

test("Confirm an empty Scheduled tab says 'Nothing scheduled.'", async ({
  context,
  page,
}, testInfo) => {
  requireLocalDatabase();
  const poster = await makePoster();
  await query("delete from announcements where posted_at is null");

  await signIn(context, poster.email);
  await page.goto("/announcements/manage");
  await click(tab(page, /^Scheduled/));
  await expect(page.getByText("Nothing scheduled.")).toBeVisible();
  await shot(page, testInfo, "nothing-scheduled");
});
