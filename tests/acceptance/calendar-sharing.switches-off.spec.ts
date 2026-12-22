import { signIn } from "../support/auth";
import { offURL } from "../support/ports";
import { expect, test } from "../support/test";
import {
  removeCalendar,
  seedCalendar,
  seedEvent,
} from "./calendar-sharing-helpers";
import { SEEDED, needsDatabase } from "./shell-helpers";

// With every feature switch off (second server), the pages the share sheets
// open from answer not found. The actions refusing with only calendar sharing
// off is in calendar-sharing.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm with the switches off the event page and the calendar's settings page answer not found and offer no sharing", async ({
  context,
}) => {
  const calendar = await seedCalendar();
  try {
    const event = await seedEvent(calendar);
    await signIn(context, SEEDED.admin);
    for (const path of [
      `/events/${event.id}`,
      `/settings/chapter/calendars/${calendar.id}`,
    ]) {
      const response = await context.request.get(path);
      expect(response.status(), path).toBe(404);
      const text = await response.text();
      expect(text, path).not.toContain("Share event");
      expect(text, path).not.toContain(`Share ${calendar.name} calendar`);
    }
  } finally {
    await removeCalendar(calendar.id);
  }
});
