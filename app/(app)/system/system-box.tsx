import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { MeterUnreadable } from "@/components/meter";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { ReadAgain } from "./read-again";

// The System page's boxes and rows.

export const box =
  "overflow-hidden rounded-md border border-border-default bg-canvas";

export function Box({
  id,
  title,
  aside,
  children,
  className,
}: {
  id: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={cn(box, className)}>
      <header className="flex items-center justify-between gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
        <h2 className={TYPE.sectionTitle}>{title}</h2>
        {aside && (
          <span className={cn("text-fg-muted", TYPE.small)}>{aside}</span>
        )}
      </header>
      {children}
    </section>
  );
}

export function Row({
  id,
  Icon,
  title,
  label,
  children,
}: {
  id: string;
  Icon: LucideIcon;
  title: string;
  label?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      id={id}
      className="flex items-start gap-3 border-t border-border-muted px-4 py-3 first:border-t-0"
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
      {/* On phones and tablets the label shares the title's line, or goes under
          it, so large text never squeezes the words below. */}
      <div className="min-w-0 flex-1 lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-x-3">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 lg:contents">
          <p className={TYPE.itemTitle}>{title}</p>
          {label && (
            <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
              {label}
            </div>
          )}
        </div>
        <div className={cn("text-fg-muted lg:col-start-1", TYPE.small)}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** What to do about the rows above it. */
export function LastRow({ children }: { children: ReactNode }) {
  return (
    <p
      className={cn(
        "border-t border-border-muted px-4 py-3 text-fg-muted",
        TYPE.small,
      )}
    >
      {children}
    </p>
  );
}

/** A setting's name. */
export const Setting = ({ children }: { children: string }) => (
  <span className="font-mono wrap-anywhere">{children}</span>
);

/** "Couldn't read", with the service that didn't answer and Try again. */
export function Unreadable({
  name,
  service,
}: {
  name: string;
  service: string;
}) {
  return (
    <MeterUnreadable
      name={name}
      service={service}
      action={<ReadAgain label="Try again" />}
    />
  );
}

export const count = (n: number) => n.toLocaleString("en-US");
export const plural = (n: number, one: string) =>
  `${count(n)} ${one}${n === 1 ? "" : "s"}`;
