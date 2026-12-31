import { CalendarRange, Plus } from "lucide-react";
import Link from "next/link";
import { Flash } from "@/components/ui/flash";
import { buttonClass } from "@/components/ui/button";
import { termRange } from "@/lib/term-dates";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { loadReviewRows } from "@/server/term-review";
import { termsComingUp } from "@/server/term-notices";
import { listTerms } from "@/server/terms";
import { HeadingAction, NoPermission } from "../../frame";
import { ComingUpFlashes } from "./coming-up";
import { listLine } from "./review-line";

// Settings › Chapter › Terms.
export const instant = false;
export default async function TermsPage() {
  await requireFeature("chapter-setup");
  const access = await getRequestAccess();
  if (
    !access ||
    !(
      can(access, "change-chapter-settings") || can(access, "change-term-dates")
    )
  ) {
    return <NoPermission />;
  }
  const db = getDb();
  const canCreate = can(access, "change-chapter-settings");
  const reviewing = canCreate && (await isOn(db, "start-a-term", access));
  const [rows, { timeZone }, reviews, coming] = await Promise.all([
    listTerms(db),
    getChapterSettings(db),
    reviewing ? loadReviewRows(db) : null,
    reviewing ? termsComingUp(db) : null,
  ]);
  const newTerm = (size: "small" | "control", className?: string) => (
    <Link
      href="/settings/chapter/terms/new"
      className={buttonClass("default", size, className)}
    >
      <Plus aria-hidden />
      New term
    </Link>
  );
  const adds = canCreate && rows.length > 0;
  return (
    <div className="flex flex-col gap-4">
      {/* First, so focus reaches it before the notices it sits above. */}
      {adds && <HeadingAction>{newTerm("small")}</HeadingAction>}
      {rows.length > 0 && !rows.some((t) => t.isCurrent) && (
        <Flash variant="attention">
          No term is current, so requirements are empty. Open the term
          you&apos;re in and make it current.
        </Flash>
      )}
      {coming && <ComingUpFlashes coming={coming} />}
      <section
        aria-label="Terms"
        className="overflow-hidden rounded-md border border-border-default"
      >
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-8 text-center">
            <CalendarRange aria-hidden className="size-6 text-fg-muted" />
            <p className="text-base leading-6 font-semibold">No terms yet</p>
            <p className="text-fg-muted">
              Add the term you&apos;re in now, then make it current.
            </p>
            {canCreate && newTerm("control")}
          </div>
        ) : (
          <ul>
            {rows.map((t) => (
              <li key={t.id} className="border-border-muted not-first:border-t">
                <Link
                  href={`/settings/chapter/terms/${t.id}`}
                  className="flex min-h-14 items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[0.9375rem] leading-5 font-semibold">
                      {t.name}
                    </span>
                    <span className="block text-[0.8125rem] leading-4.5 text-fg-muted tabular-nums">
                      {termRange(t.startsOn, t.endsOn)}
                    </span>
                    <span className="block text-[0.8125rem] leading-4.5 text-fg-muted empty:hidden">
                      {listLine(reviews?.get(t.id), timeZone)}
                    </span>
                  </span>
                  {t.isCurrent && (
                    <span className="text-[0.8125rem] leading-4.5 font-semibold text-link">
                      Current
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      {adds && newTerm("control", "w-full settings-menu:hidden")}
    </div>
  );
}
