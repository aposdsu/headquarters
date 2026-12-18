import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { getWaitlistSettings } from "@/server/waitlist";
import { formatDuration } from "@/lib/duration";
import { minutesOf } from "@/lib/waking-hours";
import { NoPermission } from "../../frame";
import { EventsForm } from "./events-form";

// Settings › Chapter › Events: rules for every event in the chapter. Editing
// and cancelling always; the waiting list's rows only while its switch is on.
export const instant = false;
export default async function EventSettingsPage() {
  await requireFeature("events");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  const db = getDb();
  const [{ chairsCanEditEvents, cancelAfterStart }, waitlist, waitlistOn] =
    await Promise.all([
      getChapterSettings(db),
      getWaitlistSettings(db),
      isOn(db, "waiting-list", access),
    ]);
  return (
    <EventsForm
      waitlist={waitlistOn}
      saved={{
        chairsCanEditEvents,
        cancelAfterStart,
        askFirst: waitlist.askFirst,
        hold: formatDuration(Math.round(waitlist.holdHours * 60)),
        start: minutesOf(waitlist.waking.start),
        end: minutesOf(waitlist.waking.end),
      }}
    />
  );
}
