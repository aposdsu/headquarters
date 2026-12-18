import { getChapterSettings } from "@/server/chapter-settings";
import { waitingCloses } from "@/server/closing";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../frame";
import { EventsForm } from "./events-form";

// Settings › Chapter › Events: rules for every event in the chapter.
export const instant = false;
export default async function EventsSettingsPage() {
  await requireFeature("events");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  const db = getDb();
  const [{ closeNeedsApproval }, waiting] = await Promise.all([
    getChapterSettings(db),
    waitingCloses(db),
  ]);
  return <EventsForm saved={{ closeNeedsApproval }} waiting={waiting} />;
}
