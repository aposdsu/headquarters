import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../frame";
import { EventSettingsForm } from "./event-settings-form";

// Settings › Chapter › Events: rules for every event in the chapter.
export const instant = false;
export default async function EventSettingsPage() {
  await requireFeature("events");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  const { chairsCanEditEvents, cancelAfterStart } =
    await getChapterSettings(getDb());
  return (
    <EventSettingsForm saved={{ chairsCanEditEvents, cancelAfterStart }} />
  );
}
