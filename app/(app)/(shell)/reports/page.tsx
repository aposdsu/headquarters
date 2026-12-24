import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Page } from "@/app/(app)/_shell/page-frame";
import { TYPE } from "@/components/ui/type";
import { chapterProgress } from "@/lib/chapter-progress";
import { midSentence } from "@/lib/mid-sentence";
import { dayDate, termWeek } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import { whosBehind } from "@/lib/whos-behind";
import {
  viewProfilesToFix,
  viewProgressReport,
} from "@/server/actions/reports";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { seesProfilesToFix, type ProfilesToFix } from "@/server/missing-fields";
import { can } from "@/server/permissions/check";
import { copyableFields } from "@/server/reports";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { PeriodTitle } from "../money/period";
import { TotalsBox, TotalsGrid } from "../money/totals";
import { StartDayNote } from "../requirements/start-day-note";
import { ChapterRequirements } from "./chapter-requirements";
import { CustomReports } from "./custom-reports";
import { ReportsTabs } from "./tabs";
import { reportTerm } from "./term";
import { WhosBehind } from "./whos-behind";

// Reports opens on Overview, the chapter's report card: how the chapter stands
// on each requirement, who's behind, and the term's members added up, all from
// the rows Member progress shows.
// Without the report builder, Custom reports has no address of its own, so
// Reports is that. The term is in the address (?term=spring-2027).
export const instant = false;

const count = (n: number) => n.toLocaleString("en-US");

/** "14", or "14 members, not counting alumni" when a status is left out. */
function missingWords({ missing, leftOut }: ProfilesToFix): string {
  const n = count(missing.length);
  return leftOut
    ? `${n} ${missing.length === 1 ? "member" : "members"}, not counting ${midSentence(leftOut)}`
    : n;
}

type Props = { searchParams: Promise<{ term?: string }> };

export default async function ReportsPage({ searchParams }: Props) {
  await requireFeature("reports");
  const { term: asked } = await searchParams;
  const access = await getRequestAccess();
  const db = getDb();
  if (
    !access ||
    !can(access, "view-reports") ||
    !(await isOn(db, "report-builder", access))
  ) {
    return <CustomReports term={asked} />;
  }
  const { terms, term } = await reportTerm(db, asked);
  const fixes = seesProfilesToFix(access);
  const tabs = (
    <ReportsTabs current="overview" builder profiles={fixes} term={asked} />
  );
  if (!term) {
    return (
      <Page title="Reports" width="list">
        {tabs}
        {/* Placeholder copy, not yet worded by the designer. */}
        <p className="text-fg-muted">Add a term first, in Settings › Terms.</p>
      </Page>
    );
  }
  const actor = await getRequestActor();
  const [result, profiles] = await Promise.all([
    viewProgressReport(db, actor, { termId: term.id }),
    fixes ? viewProfilesToFix(db, actor, {}) : null,
  ]);
  if (!result.ok) notFound();
  const rows = whosBehind(result.data);
  const { requirements, members } = chapterProgress(result.data);
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const week = termWeek(term, today);
  const when = week
    ? `Week ${week.number} of ${week.of}`
    : term.endsOn < today
      ? `Ended ${dayDate(term.endsOn)}`
      : null;
  const copyable = await copyableFields(
    db,
    access,
    rows.map((r) => r.memberId),
    ["email", "phone"],
  );
  return (
    <Page
      title="Reports"
      width="full"
      period={
        <PeriodTitle
          terms={terms}
          term={term}
          href={(t) => `/reports?term=${t.slug}`}
        />
      }
    >
      {tabs}
      {requirements.length > 0 && (
        <StartDayNote termId={term.id} className="mb-4" />
      )}
      <TotalsGrid
        hidden={false}
        boxes={
          <TotalsBox
            id="term-members"
            title={term.name}
            rows={[
              { name: "Members", figure: count(members.owing) },
              {
                name: "Behind on something",
                figure: count(members.behind),
                danger: members.behind > 0,
              },
              { name: "On pace", figure: count(members.onPace) },
              { name: "Met everything", figure: count(members.met) },
              // Placeholder copy, not yet worded by the designer.
              ...(members.notStarted > 0
                ? [{ name: "Not started", figure: count(members.notStarted) }]
                : []),
            ]}
          />
        }
        after={
          profiles?.ok && (
            <TotalsBox
              id="profiles-to-fix"
              title="Profiles"
              rows={[
                {
                  name: "Missing fields",
                  figure: missingWords(profiles.data),
                  words: true,
                },
                {
                  name: "Email bounces",
                  figure: count(profiles.data.bounces.length),
                },
              ]}
            >
              <Link
                href={`/reports/profiles${asked ? `?term=${encodeURIComponent(asked)}` : ""}`}
                prefetch={false}
                className={cn(
                  "flex items-center justify-between border-t border-border-muted px-4 py-2.5 text-link hover:bg-control-hover max-lg:min-h-11",
                  TYPE.body,
                )}
              >
                See who
                <ChevronRight aria-hidden className="size-4 text-fg-muted" />
              </Link>
            </TotalsBox>
          )
        }
      >
        <div className="flex flex-col gap-4">
          <ChapterRequirements
            requirements={requirements}
            slug={term.slug}
            when={when}
            maySet={can(access, "set-requirements")}
          />
          {requirements.length > 0 && (
            <WhosBehind rows={rows} term={term} copyable={copyable} />
          )}
        </div>
      </TotalsGrid>
    </Page>
  );
}
