import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { CopyContactButtons } from "@/components/copy-contact-buttons";
import { RequirementLabel } from "@/components/requirement-label";
import { MemberAvatar } from "@/components/ui/avatar";
import { Counter } from "@/components/ui/label";
import { StatusLabel } from "@/components/ui/status-label";
import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { NAMED, type BehindRow } from "@/lib/whos-behind";
import type { ContactField } from "@/server/reports";
import { copyBehind } from "./actions";

const ROWS = 8;
const PHONE_ROWS = 5;

/**
 * Members behind, on the report card: the members furthest behind, with what
 * they're behind on and any credit still waiting to be counted, so nobody is
 * chased for hours they've put in. The copy buttons take everyone behind.
 */
export function WhosBehind({
  rows,
  term,
  copyable,
}: {
  rows: BehindRow[];
  term: { id: string; slug: string };
  /** The contact fields the viewer may see, one Copy button each. */
  copyable: ContactField[];
}) {
  const total = rows.length.toLocaleString("en-US");
  const copyButtons = rows.length > 0 && copyable.length > 0 && (
    <CopyContactButtons
      fields={copyable}
      copy={copyBehind.bind(null, term.id)}
    />
  );
  return (
    <TooltipProvider>
      <section
        aria-labelledby="whos-behind"
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
          <h2 id="whos-behind" className={TYPE.sectionTitle}>
            Members behind
          </h2>
          <Counter>{total}</Counter>
          <span className="ml-auto max-md:hidden">{copyButtons}</span>
        </div>
        {copyButtons && (
          <div className="border-b border-border-muted px-4 py-2 md:hidden">
            {copyButtons}
          </div>
        )}
        {rows.length === 0 ? (
          <p className="flex min-h-11 items-center px-4 py-3 text-fg-muted">
            No members behind.
          </p>
        ) : (
          <ul>
            {rows.slice(0, ROWS).map((r, i) => (
              <li
                key={r.memberId}
                className={cn(
                  "relative flex flex-wrap gap-3 border-b border-border-muted px-4 py-3 hover:bg-control-hover",
                  i >= PHONE_ROWS && "max-md:hidden",
                )}
              >
                <MemberAvatar initials={r.initials} size={32} />
                {/* Goes under the avatar once larger text leaves too little
                    room beside it for a requirement's name. */}
                <div className="min-w-0 grow basis-32">
                  {/* The link covers the row, so the whole row opens it. */}
                  <Link
                    href={`/members/${r.memberId}`}
                    prefetch={false}
                    className="font-semibold after:absolute after:inset-0"
                  >
                    {r.name}
                  </Link>
                  <p className={cn("text-fg-muted", TYPE.small)}>
                    {[r.accountType, `Behind on ${r.behindOn}`, r.waiting]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <Requirements all={r.requirements} />
                </div>
              </li>
            ))}
            <li>
              <Link
                href={`/reports/progress?term=${term.slug}&show=behind`}
                aria-label="See all in Member progress"
                prefetch={false}
                className={cn(
                  "flex items-center justify-between px-4 py-2.5 text-link hover:bg-control-hover max-lg:min-h-11",
                  TYPE.body,
                )}
              >
                See all
                <ChevronRight aria-hidden className="size-4 text-fg-muted" />
              </Link>
            </li>
          </ul>
        )}
      </section>
    </TooltipProvider>
  );
}

/** At most three labels, then "+2", whose tooltip names the rest. */
function Requirements({ all }: { all: BehindRow["requirements"] }) {
  const rest = all.slice(NAMED).map((r) => r.name);
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {all.slice(0, NAMED).map((r) => (
        <RequirementLabel key={r.name} color={r.color}>
          {r.name}
        </RequirementLabel>
      ))}
      {rest.length > 0 && (
        <Tooltip label={rest.join(", ")}>
          {/* Above the row's link, so it can be pointed at and focused. */}
          <button
            type="button"
            aria-label={`${rest.length} more: ${rest.join(", ")}`}
            className="relative z-10 rounded-full"
          >
            <StatusLabel>{`+${rest.length}`}</StatusLabel>
          </button>
        </Tooltip>
      )}
    </div>
  );
}
