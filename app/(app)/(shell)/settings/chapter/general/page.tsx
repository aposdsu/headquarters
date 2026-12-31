import { like, sql } from "drizzle-orm";
import { chapterLogoUrl } from "@/app/(app)/_shell/load";
import { otherTimeZones } from "@/lib/time-zones";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { positions } from "@/server/db/schema";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { getTerm, termIncludingToday } from "@/server/terms";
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
  const current = await termIncludingToday(getDb());
  const term = current && (await getTerm(getDb(), current.id));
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
          appName: settings.appName,
          contactEmail: settings.contactEmail ?? "",
          timeZone: settings.timeZone,
          color: settings.color,
          workspaceDomain: domain ?? "",
          progressSoFar: settings.progressSoFar,
          behindEmailDays: String(settings.behindEmailDays),
          showEndedPositions: settings.showEndedPositions,
        }}
        requirements={requirements}
        currentTerm={term && { name: term.name, endsOn: term.endsOn }}
        today={chapterToday(settings.timeZone)}
        accountsOnDomain={accounts?.count ?? 0}
        logoUrl={await chapterLogoUrl(settings.logoFileKey)}
        otherZones={otherTimeZones(settings.timeZone)}
      />
    </KeptPage>
  );
}
