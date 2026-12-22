import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { officerWith } from "./officer-table-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import { asksBeforeLeaving, recordDialogs, signOut } from "./sign-out-helpers";

// Signing out from a form that asks before it's left: signing out is asked for,
// so the browser's own question mustn't get in its way.
needsDatabase();

test("Confirm signing out from New event with an unsaved title asks no Leave site question, opens sign-in and keeps display settings", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith("edit-all-calendars");
  await signIn(context, officer.email);
  await page.goto("/events/new");
  // A real click and key presses: without them the browser never asks.
  const title = page.getByLabel("Title");
  await click(title);
  await title.pressSequentially("Unsaved event");
  await expect.poll(() => asksBeforeLeaving(page)).toBe(true);
  await page.evaluate(() => localStorage.setItem("theme", "dark"));

  const asked = recordDialogs(page);
  await signOut(page, "the account menu", officer.lastName);
  await shot(page, testInfo, "signed-out-from-new-event");
  expect(asked, "the browser asked before leaving").toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("theme"))).toBe("dark");
});
