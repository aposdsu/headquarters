import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { googleAddress } from "@/server/google/accounts";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../../frame";
import { loadCalendarFormData } from "../form-data";
import { FindCalendar } from "./find-calendar";

// Settings › Chapter › Calendars › Add subscribed calendar.
export const instant = false;
export default async function SubscribePage() {
  await requireFeature("subscribed-calendars");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-calendars")) return <NoPermission />;
  const db = getDb();
  const settings = await getChapterSettings(db);
  return (
    <FindCalendar
      shareWith={googleAddress("calendar") ?? ""}
      data={await loadCalendarFormData(db, access)}
      timeZone={settings.timeZone}
    />
  );
}
