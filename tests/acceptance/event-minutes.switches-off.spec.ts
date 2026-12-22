import { signIn } from "../support/auth";
import { offURL } from "../support/ports";
import { expect, test } from "../support/test";
import { driveDoc, makeMeeting, seedMinutes } from "./event-minutes-helpers";
import { needsDatabase } from "./shell-helpers";

// With every feature switch off (second server) an event with minutes answers
// not found and nothing on the home page leads to the Doc. The minutes switch
// on its own, and the actions refusing, are in event-minutes.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm with the switches off an event's minutes can't be reached: its page answers not found and no link points to the Doc", async ({
  context,
  page,
}) => {
  const m = await makeMeeting();
  const doc = await driveDoc();
  await seedMinutes(m.eventId, doc, m.organiser.id);
  await signIn(context, m.organiser.email);
  const response = await context.request.get(`/events/${m.eventId}`);
  expect(response.status()).toBe(404);
  await page.goto("/");
  await expect(page.locator(`a[href*="${doc.id}"]`)).toHaveCount(0);
});
