import { ChevronRight, Circle, CircleCheck, Lock } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// A step in a checklist: whether it's done, its title, what to do or what was
// done, and the way to it. The next step to do carries its own button in
// place of the chevron; a step waiting on another says what it needs first
// and isn't a link.

export type ChecklistRowProps = {
  title: string;
  done: boolean;
  optional?: boolean;
  /** What to do while not done, or what was set up once done. */
  description: string;
  /** A line to notice under it, such as when a done step takes effect. */
  note?: string;
  href: string;
  /** The next step's button. */
  button?: string;
  /** What this step is waiting for, such as "Add groups first.". */
  locked?: string;
};

export function ChecklistRow({
  title,
  done,
  optional = false,
  description,
  note,
  href,
  button,
  locked,
}: ChecklistRowProps) {
  const Icon = done ? CircleCheck : Circle;
  const body = (
    <>
      <Icon
        aria-hidden
        className={cn(
          "size-5 shrink-0",
          done ? "text-done-fg" : "text-fg-muted",
        )}
      />
      <span className="min-w-0 flex-1">
        {done && <span className="sr-only">Done: </span>}
        <span className="flex flex-wrap items-center gap-2">
          <span className={TYPE.itemTitle}>{title}</span>
          {optional && <StatusLabel>Optional</StatusLabel>}
        </span>
        <span className={cn("block text-fg-muted", TYPE.small)}>
          {description}
        </span>
        {note && (
          <span className={cn("mt-1 block text-attention-fg", TYPE.small)}>
            {note}
          </span>
        )}
        {locked && (
          <span
            className={cn(
              "mt-1 flex items-center gap-1 text-fg-muted",
              TYPE.small,
            )}
          >
            <Lock aria-hidden className="size-3.5 shrink-0" />
            {locked}
          </span>
        )}
        {button && (
          <Link
            href={href}
            prefetch={false}
            className={buttonClass(
              "primary",
              "bar",
              "mt-3 lg:h-8 lg:px-3 lg:font-medium",
            )}
          >
            {button}
          </Link>
        )}
      </span>
    </>
  );
  const row = "flex items-center gap-3 py-3 pr-3 pl-4";
  return (
    <li className="border-t border-border-muted first:border-0">
      {locked || button ? (
        <div className={row}>{body}</div>
      ) : (
        <Link
          href={href}
          prefetch={false}
          className={cn(row, "focus-inside hover:bg-control-hover")}
        >
          {body}
          <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
        </Link>
      )}
    </li>
  );
}

/** How far a checklist is, as a blue bar: filling it isn't good or bad. */
export function ChecklistProgress({
  done,
  total,
  label,
}: {
  done: number;
  total: number;
  label: string;
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      className="h-2 overflow-hidden rounded-full bg-progress-track"
    >
      <div
        className="h-full rounded-full bg-accent-emphasis"
        style={{ width: `${(done / total) * 100}%` }}
      />
    </div>
  );
}
