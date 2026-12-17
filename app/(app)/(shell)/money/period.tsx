import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import type { MoneyTerm } from "@/server/dues";

// The period in the title: "‹ Spring 2027 ›" after the page's name, with the
// term kept in the address (?term=spring-2027) so Back and shared links keep
// it. A side with no term to go to is disabled.

const arrow = buttonClass("invisible", "icon", "size-10 lg:size-8");

export function PeriodTitle({
  terms,
  term,
  href,
}: {
  /** Oldest first. */
  terms: MoneyTerm[];
  term: MoneyTerm;
  /** The address for another term. */
  href: (term: MoneyTerm) => string;
}) {
  const at = terms.findIndex((t) => t.id === term.id);
  const before = terms[at - 1];
  const after = terms[at + 1];
  return (
    <span className="flex shrink-0 items-center gap-1">
      {before ? (
        <Link
          href={href(before)}
          aria-label={`Previous term, ${before.name}`}
          className={arrow}
        >
          <ChevronLeft aria-hidden />
        </Link>
      ) : (
        <button
          type="button"
          disabled
          aria-label="No earlier term"
          className={arrow}
        >
          <ChevronLeft aria-hidden />
        </button>
      )}
      <span className="text-xl leading-7 font-semibold whitespace-nowrap text-fg-muted lg:text-2xl lg:leading-8">
        {term.name}
      </span>
      {after ? (
        <Link
          href={href(after)}
          aria-label={`Next term, ${after.name}`}
          className={arrow}
        >
          <ChevronRight aria-hidden />
        </Link>
      ) : (
        <button
          type="button"
          disabled
          aria-label="No later term"
          className={arrow}
        >
          <ChevronRight aria-hidden />
        </button>
      )}
    </span>
  );
}
