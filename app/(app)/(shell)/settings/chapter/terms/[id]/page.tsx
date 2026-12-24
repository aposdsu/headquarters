import { CalendarRange, ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { KeptPage } from "@/components/kept-page";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { termUsage } from "@/server/actions/terms";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { notFoundOrKept } from "@/server/kept-page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { loadReviewRows } from "@/server/term-review";
import { switchedOn } from "@/server/term-source";
import { listTerms } from "@/server/terms";
import { NoPermission } from "../../../frame";
import { reviewLine } from "../review-line";
import { TermForm } from "../term-form";

// Settings › Chapter › Terms › one term.
export const instant = false;
export default async function TermPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireFeature("chapter-setup");
  const { id } = await params;
  const access = await getRequestAccess();
  const canRename = !!access && can(access, "change-chapter-settings");
  const canChangeDates = !!access && can(access, "change-term-dates");
  if (!canRename && !canChangeDates) {
    return (
      <KeptPage lost="not-allowed">
        <NoPermission />
      </KeptPage>
    );
  }
  if (!z.uuid().safeParse(id).success) notFound();
  const db = getDb();
  const [terms, { timeZone }] = await Promise.all([
    listTerms(db),
    getChapterSettings(db),
  ]);
  const term = terms.find((t) => t.id === id);
  if (!term) return notFoundOrKept();
  const row = (await loadReviewRows(db)).get(term.id);
  const review =
    canRename && (await isOn(db, "start-a-term", access)) ? row : undefined;
  // Only a term HQ is still to start, while it's starting terms by itself.
  const carries =
    row?.state === "waiting" && row.settled && (await switchedOn(db))
      ? { reviewed: row.reviewed !== null }
      : null;
  const version = [
    term.name,
    term.startsOn,
    term.endsOn,
    term.requirementsStartOn,
    term.isCurrent,
  ].join();
  const form = (
    <TermForm
      // The page can be kept for going back to: once the term has changed, by
      // another term taking the current mark, say, the form starts again.
      key={version}
      term={term}
      others={terms.filter((t) => t !== term)}
      today={chapterToday(timeZone)}
      canRename={canRename}
      canChangeDates={canChangeDates}
      usage={await termUsage(db, term.id)}
      carries={carries}
    />
  );
  if (!review) return <KeptPage version={version}>{form}</KeptPage>;
  return (
    <KeptPage version={version}>
      <div className="flex flex-col gap-4">
        <Link
          href={`/settings/chapter/terms/${term.id}/start`}
          className="flex min-h-14 items-center gap-3 rounded-md border border-border-default px-4 py-3 hover:bg-control-hover"
        >
          <CalendarRange
            aria-hidden
            className="size-5 shrink-0 text-fg-muted"
          />
          <span className="min-w-0 flex-1">
            <span className={cn("block", TYPE.itemTitle)}>
              {`What ${review.past ? "carried" : "carries"} over from ${review.from}`}
            </span>{" "}
            <span className={cn("block text-fg-muted", TYPE.small)}>
              {reviewLine(review, timeZone)}
            </span>
          </span>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
        </Link>
        {form}
      </div>
    </KeptPage>
  );
}
