import { chapterLogoUrl } from "@/app/(app)/_shell/load";
import { otherTimeZones } from "@/lib/time-zones";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../frame";
import { GeneralForm } from "./general-form";

// Settings › Chapter › General (DESIGN.md › Chapter settings › General).
export const instant = false;
export default async function GeneralPage() {
  await requireFeature("chapter-setup");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  const settings = await getChapterSettings(getDb());
  return (
    <GeneralForm
      saved={{
        name: settings.name,
        timeZone: settings.timeZone,
        color: settings.color,
      }}
      logoUrl={await chapterLogoUrl(settings.logoFileKey)}
      otherZones={otherTimeZones(settings.timeZone)}
    />
  );
}
