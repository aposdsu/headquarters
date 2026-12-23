import { formatDuration } from "@/lib/duration";
import { minutesOf } from "@/lib/waking-hours";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { waitingCloses } from "@/server/closing";
import { getDb } from "@/server/db";
import { upcomingWithChairCredit } from "@/server/events";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { getWaitlistSettings } from "@/server/waitlist";
import { KeptPage } from "@/components/kept-page";
import { NoPermission } from "../../frame";
import { EventsForm } from "./events-form";

// Settings › Chapter › Events: rules for every event in the chapter. The
// waiting list's section shows only while its own switch is on.
export const instant = false;
export default async function EventSettingsPage() {
  await requireFeature("events");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return (
      <KeptPage lost="not-allowed">
        <NoPermission />
      </KeptPage>
    );
  }
  const db = getDb();
  const [
    waitingList,
    { askFirst, holdHours, waking },
    settings,
    waiting,
    withChairCredit,
  ] = await Promise.all([
    isOn(db, "waiting-list", access),
    getWaitlistSettings(db),
    getChapterSettings(db),
    waitingCloses(db),
    upcomingWithChairCredit(db),
  ]);
  return (
    <KeptPage>
      <EventsForm
        saved={{
          askFirst,
          hold: formatDuration(Math.round(holdHours * 60)),
          start: minutesOf(waking.start),
          end: minutesOf(waking.end),
          chairsCanEditEvents: settings.chairsCanEditEvents,
          cancelAfterStart: settings.cancelAfterStart,
          closeNeedsApproval: settings.closeNeedsApproval,
          chairCredit: settings.chairCredit,
          closeTaskTo: settings.closeTaskTo,
        }}
        waitingList={waitingList}
        waiting={waiting}
        withChairCredit={withChairCredit.map((e) => ({
          id: e.id,
          label: `${e.title} · ${formatChapterTime(e.startsAt, settings.timeZone, "EEE, MMM d")}`,
        }))}
      />
    </KeptPage>
  );
}
