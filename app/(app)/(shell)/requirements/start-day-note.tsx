import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { requirementsStarted, startDayHref } from "@/lib/requirements-start";
import { dayDate } from "@/lib/term-dates";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { getTerm } from "@/server/terms";

/**
 * Why nobody is behind in a term whose requirements haven't started, for
 * officers: the day they do, or that nobody has chosen it, with the way to
 * choose it for whoever may. Nothing once they've started.
 * Placeholder copy, not yet worded by the designer.
 */
export async function StartDayNote({
  termId,
  className,
}: {
  termId: string;
  className?: string;
}) {
  const db = getDb();
  const [term, { timeZone }, access] = await Promise.all([
    getTerm(db, termId),
    getChapterSettings(db),
    getRequestAccess(),
  ]);
  if (!term || requirementsStarted(term, chapterToday(timeZone))) return null;
  if (term.requirementsStartOn) {
    return (
      <Flash variant="info" className={className}>
        {`Requirements start on ${dayDate(term.requirementsStartOn)}. Nobody is behind before then.`}
      </Flash>
    );
  }
  const mayChoose =
    !!access &&
    can(access, "change-term-dates") &&
    (await isOn(db, "chapter-setup", access));
  return (
    <Flash
      variant="attention"
      className={className}
      action={
        mayChoose && (
          <Link
            href={startDayHref(term.id)}
            className={buttonClass("default", "small")}
          >
            Choose the day
          </Link>
        )
      }
    >
      {`Requirements haven't started in ${term.name}, because nobody has chosen the day they start.`}
    </Flash>
  );
}
