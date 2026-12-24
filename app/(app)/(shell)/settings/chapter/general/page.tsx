import { like, sql } from "drizzle-orm";
import { chapterLogoUrl } from "@/app/(app)/_shell/load";
import { otherTimeZones } from "@/lib/time-zones";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { positions } from "@/server/db/schema";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { googleAddress } from "@/server/google/accounts";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { KeptPage } from "@/components/kept-page";
import { NoPermission } from "../../frame";
import { GeneralForm } from "./general-form";

// Settings › Chapter › General.
export const instant = false;
export default async function GeneralPage() {
  await requireFeature("chapter-setup");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return (
      <KeptPage lost="not-allowed">
        <NoPermission />
      </KeptPage>
    );
  }
  const settings = await getChapterSettings(getDb());
  const domain = settings.workspaceDomain;
  const requirements = await isOn(getDb(), "requirements", access);
  // A saved domain has no "%" or "_", so it needs no escaping.
  const [accounts] = domain
    ? await getDb()
        .select({ count: sql<number>`count(*)::int` })
        .from(positions)
        .where(like(positions.accountEmail, `%@${domain}`))
    : [];
  return (
    <KeptPage>
      <GeneralForm
        saved={{
          name: settings.name,
          contactEmail: settings.contactEmail ?? "",
          timeZone: settings.timeZone,
          color: settings.color,
          workspaceDomain: domain ?? "",
          progressSoFar: settings.progressSoFar,
          showEndedPositions: settings.showEndedPositions,
        }}
        sendingEmail={googleAddress("sending")}
        requirements={requirements}
        accountsOnDomain={accounts?.count ?? 0}
        logoUrl={await chapterLogoUrl(settings.logoFileKey)}
        otherZones={otherTimeZones(settings.timeZone)}
      />
    </KeptPage>
  );
}
