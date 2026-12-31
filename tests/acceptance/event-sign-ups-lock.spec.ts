import { randomUUID } from "node:crypto";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { dayName, pickDate } from "./announcements-helpers";
import { execMemberId } from "./events-helpers";
import { plusDays } from "./free-time-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

// The "Sign-ups lock" field on New event.

needsDatabase();

test("Confirm on New event the sign-ups lock follows the start date until it is changed, and a chosen lock stays when the date moves again", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  // The form is for someone who can add events, which a requirement's calendar
  // gives the seeded officer on a fresh database.
  const made = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name: `Service ${randomUUID().slice(0, 6)}`, kind: "hours" },
  );
  expect(made.ok).toBe(true);
  const { timeZone } = await getChapterSettings(getDb());
  // Far enough ahead that 5:00 PM the day before is still to come at any hour.
  const today = chapterToday(timeZone);
  const day = (ahead: number) =>
    new Date(`${plusDays(today, ahead)}T12:00:00Z`);
  const shows = (date: Date) => new RegExp(`${dayName(date)}(?!\\d)`);

  await page.goto("/events/new");
  const startDate = page.getByLabel("Start date");
  const lockDate = page.getByLabel("Sign-ups lock date");
  const lockTime = page.getByLabel("Sign-ups lock time");

  // Going into the lock's time and out again is not choosing a lock.
  await click(lockTime);
  await lockTime.press("Tab");

  await pickDate(page, startDate, day(10));
  await expect(startDate).toContainText(shows(day(10)));
  await expect(lockDate).toContainText(shows(day(9)));
  await expect(lockTime).toHaveValue("5:00 PM");
  await shot(page, testInfo, "sign-ups-lock-follows-start");

  await lockTime.fill("3:00 PM");
  await lockTime.press("Enter");
  await pickDate(page, startDate, day(17));
  await expect(startDate).toContainText(shows(day(17)));
  await expect(lockDate).toContainText(shows(day(9)));
  await expect(lockTime).toHaveValue("3:00 PM");
  await shot(page, testInfo, "sign-ups-lock-stays-when-chosen");
});
