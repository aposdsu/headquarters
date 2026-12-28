import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import {
  totalFigure,
  type ChapterProgress,
  type ChapterRequirement,
} from "@/lib/chapter-progress";
import { cn } from "@/lib/utils";

/**
 * Requirements, on the report card: how the whole chapter stands on each one.
 * A row opens Member progress sorted by it, least done first.
 */
export function ChapterRequirements({
  requirements,
  slug,
  when,
  maySet,
}: {
  requirements: ChapterProgress["requirements"];
  /** The term's, for the rows' links. */
  slug: string;
  /** "Week 7 of 16", or "Ended Sat, Dec 12"; null before the term starts. */
  when: string | null;
  /** Whether the viewer can set requirements. */
  maySet: boolean;
}) {
  return (
    <section
      aria-labelledby="chapter-requirements"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
        <h2 id="chapter-requirements" className={TYPE.sectionTitle}>
          Requirements
        </h2>
        {requirements.length > 0 && <Counter>{requirements.length}</Counter>}
        {when && (
          <span
            className={cn("ml-auto text-fg-muted tabular-nums", TYPE.small)}
          >
            {when}
          </span>
        )}
      </div>
      {requirements.length === 0 ? (
        <div className="px-4 py-6 text-center">
          <h3 className={TYPE.sectionTitle}>No requirements yet</h3>
          <p className="text-fg-muted">
            Each requirement shows here with how the chapter is doing.
          </p>
          {maySet && (
            <Link
              href="/requirements"
              className={buttonClass("default", "control", "mt-3")}
            >
              Set requirements
            </Link>
          )}
        </div>
      ) : (
        <ul>
          {requirements.map((r) => (
            <li
              key={r.requirementId}
              className="border-border-muted not-first:border-t"
            >
              <Link
                href={
                  nobodyOwes(r) && maySet
                    ? `/requirements/${r.requirementId}?term=${slug}&tab=required-amounts`
                    : `/reports/progress?term=${slug}&sort=${r.requirementId}`
                }
                prefetch={false}
                className="flex items-center gap-2 px-4 py-3 focus-inside hover:bg-control-hover"
              >
                <Row r={r} maySet={maySet} />
                <ChevronRight
                  aria-hidden
                  className="size-4 shrink-0 text-fg-muted"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** "605h done", "1 event done", "76% average attendance". */
function done(r: ChapterRequirement): string {
  if (r.kind === "percentage") {
    return r.average === null
      ? "No events done yet"
      : `${r.average}% average attendance`;
  }
  const total = totalFigure(r.kind, r.total);
  if (r.kind === "hours") return `${total} done`;
  return `${total} ${r.total === 1 ? "event" : "events"} done`;
}

/** A percentage requirement nobody owes: there's nobody to work out attendance for. */
function nobodyOwes(r: ChapterRequirement): boolean {
  return r.owing === 0 && r.kind === "percentage";
}

function Row({ r, maySet }: { r: ChapterRequirement; maySet: boolean }) {
  const name = <span className={TYPE.itemTitle}>{r.name}</span>;
  // Nothing is asked of anyone, so there's only what's been done.
  if (r.owing === 0) {
    return (
      <span className="min-w-0 flex-1">
        <span className="block">{name}</span>
        <span className={cn("block tabular-nums", TYPE.small)}>
          {/* Attendance is
              only worked out for members who owe a percentage requirement, so
              a 0 here would say nobody came. */}
          {r.kind === "percentage" ? (
            <span className="flex flex-wrap justify-between gap-x-2">
              Nobody owes it yet
              {maySet && (
                <span className="text-link">Set required amounts</span>
              )}
            </span>
          ) : (
            `${totalFigure(r.kind, r.total)} this term`
          )}
        </span>
      </span>
    );
  }
  const fine = r.met + r.onPace;
  const cant = r.cantMeet > 0 ? `, ${r.cantMeet} of them can't meet it` : "";
  return (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-baseline justify-between gap-x-2">
        {name}
        <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
          {done(r)}
        </span>
      </span>
      <span
        role="img"
        aria-label={`${r.name}: of ${r.owing} ${r.owing === 1 ? "member" : "members"}, ${r.met} met, ${r.onPace} on pace, ${r.behind} behind${cant}${r.notStarted > 0 ? `, ${r.notStarted} not started` : ""}`}
        className="mt-2.5 mb-2 flex h-2 gap-0.5 overflow-hidden rounded-full"
      >
        {fine > 0 && (
          <span className="bg-progress-fill" style={{ flex: fine }} />
        )}
        {r.behind > 0 && (
          <span
            className="bg-progress-fill-danger"
            style={{ flex: r.behind }}
          />
        )}
        {r.notStarted > 0 && (
          <span className="bg-progress-track" style={{ flex: r.notStarted }} />
        )}
      </span>
      <span
        className={cn(
          "flex flex-wrap justify-between gap-x-2 tabular-nums",
          TYPE.small,
        )}
      >
        <span>
          {r.met} met · {r.onPace} on pace
        </span>
        <span
          className={cn(
            "ml-auto",
            r.behind > 0 ? "font-semibold text-danger-fg" : "text-fg-muted",
          )}
        >
          {r.behind > 0
            ? `${r.behind} behind${cant}`
            : r.notStarted > 0
              ? `${r.notStarted} not started`
              : "No one behind"}
        </span>
      </span>
    </span>
  );
}
