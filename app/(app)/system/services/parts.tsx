import type { ReactNode } from "react";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { formatChapterTime } from "@/server/chapter-time";
import type { Read } from "@/server/services/reading";

// What both Services pages show of a service's reading.

/** A number's place on the very first visit, until its service answers. */
export function SkeletonBar({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block h-3 w-24 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none noscript:hidden",
        className,
      )}
    />
  );
}

export const BOX =
  "overflow-hidden rounded-md border border-border-default bg-canvas";

export function Box({
  title,
  aside,
  children,
  className,
}: {
  title?: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn(BOX, className)}>
      {title && (
        <header className="flex min-h-12 items-center justify-between gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
          <h2 className={TYPE.sectionTitle}>{title}</h2>
          {aside && (
            <span className={cn("text-fg-muted", TYPE.small)}>{aside}</span>
          )}
        </header>
      )}
      {children}
    </section>
  );
}

export type Status = "Working" | "Problem" | "Didn't answer" | null;

/** A service's status, from its own answer and its status page. */
export function statusOf(read: Read | undefined): Status {
  if (!read) return null;
  const { reading } = read;
  if (reading.kind === "no-answer") return "Didn't answer";
  if (reading.problem === null) return null;
  return reading.problem ? "Problem" : "Working";
}

/** Only trouble has a color. */
export function StatusWord({ status }: { status: Status }) {
  if (status === null) return null;
  if (status === "Working")
    return <span className="text-fg-muted">Working</span>;
  return (
    <StatusLabel variant={status === "Problem" ? "attention" : "danger"}>
      {status}
    </StatusLabel>
  );
}

export const timeOf = (at: string | null, timeZone: string) =>
  at ? formatChapterTime(new Date(at), timeZone, "MMM d, h:mm a") : null;

/** "Not recorded" marks a gap to close before handover. */
export function AccountName({ account }: { account: string | undefined }) {
  return account ? (
    <span className="break-all">{account}</span>
  ) : (
    <span className="text-attention-fg">Not recorded</span>
  );
}

export function ExternalLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-link underline"
    >
      {children}
    </a>
  );
}
