import { getChapterSettings } from "@/server/chapter-settings";
import { listCalendars } from "@/server/calendars";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../../frame";
import { CalendarForm } from "../calendar-form";
import { loadCalendarFormData } from "../form-data";

// Settings › Chapter › Calendars › New calendar.
export const instant = false;
export default async function NewCalendarPage() {
  await requireFeature("month-calendar");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-calendars")) return <NoPermission />;
  const db = getDb();
  return (
    <CalendarForm
      calendar={null}
      data={await loadCalendarFormData(db, access)}
      others={(await listCalendars(db)).filter((c) => !c.requirementId)}
      timeZone={(await getChapterSettings(db)).timeZone}
    />
  );
}
