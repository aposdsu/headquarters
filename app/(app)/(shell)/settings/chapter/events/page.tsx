import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { getWaitlistSettings } from "@/server/waitlist";
import { formatDuration } from "@/lib/duration";
import { minutesOf } from "@/lib/waking-hours";
import { NoPermission } from "../../frame";
import { EventsForm } from "./events-form";

// Settings › Chapter › Events: rules for every event in the chapter. For now
// they are the waiting list's: whether members joining may choose "Ask me
// first", and how long a spot is held for them.
export const instant = false;
export default async function EventSettingsPage() {
  await requireFeature("waiting-list");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  const { askFirst, holdHours, waking } = await getWaitlistSettings(getDb());
  return (
    <EventsForm
      saved={{
        askFirst,
        hold: formatDuration(Math.round(holdHours * 60)),
        start: minutesOf(waking.start),
        end: minutesOf(waking.end),
      }}
    />
  );
}
