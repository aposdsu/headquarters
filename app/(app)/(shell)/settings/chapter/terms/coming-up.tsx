import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { dayDate } from "@/lib/term-dates";
import {
  LAST_WITHIN,
  REVIEW_WITHIN,
  type ComingUp,
} from "@/server/term-notices";

/** Above the list of terms: one to review soon, and nothing after the last. */
export function ComingUpFlashes({ coming }: { coming: ComingUp }) {
  const { unreviewed, last } = coming;
  return (
    <>
      {unreviewed
        .filter((u) => u.days <= REVIEW_WITHIN)
        .map(({ term }) => (
          <Flash
            key={term.id}
            variant="attention"
            action={
              <Link
                href={`/settings/chapter/terms/${term.id}/start`}
                className={buttonClass("default", "small")}
              >
                Review it
              </Link>
            }
          >
            {`${term.name} starts on ${dayDate(term.startsOn)}, and nobody has reviewed what carries over.`}
          </Flash>
        ))}
      {last && last.days <= LAST_WITHIN && (
        <Flash
          variant="attention"
          action={
            <Link
              href="/settings/chapter/terms/new"
              className={buttonClass("default", "small")}
            >
              New term
            </Link>
          }
        >
          {last.days < 0
            ? `${last.term.name} ended on ${dayDate(last.term.endsOn)}, and there's no term after it. Only admins have their permissions.`
            : `${last.term.name} ends on ${dayDate(last.term.endsOn)}, and there's no term after it. Only admins have their permissions until the next one starts.`}
        </Flash>
      )}
    </>
  );
}
