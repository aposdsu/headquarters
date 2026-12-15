import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// DESIGN.md › Components › Banner: a strip for something that concerns the
// whole chapter, such as an admin warning (Google disconnected). It takes the
// flash's variant colors, has no radius and a border on its bottom only, and
// runs through the page padding. Admin warnings have no x: they stay until
// what they warn about is fixed. The link goes to its own line on phones.

const VARIANT = {
  attention: {
    box: "border-attention-border bg-attention-muted",
    icon: "text-attention-fg",
  },
  danger: {
    box: "border-danger-border bg-danger-muted",
    icon: "text-danger-fg",
  },
};

export function Banner({
  variant = "attention",
  children,
  action,
  className,
}: {
  variant?: keyof typeof VARIANT;
  /** The text, with its lead in a <strong>. */
  children: ReactNode;
  /** The link after the text ("Reconnect"). */
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "-mx-4 flex min-h-10 flex-wrap items-start gap-x-2 gap-y-1 border-b px-3 py-3 md:items-center md:px-6 md:py-1 lg:px-4",
        VARIANT[variant].box,
        className,
      )}
    >
      <CircleAlert
        aria-hidden
        className={cn("mt-0.5 size-4 shrink-0 md:mt-0", VARIANT[variant].icon)}
      />
      <span className="min-w-0 [&_strong]:font-semibold">{children}</span>
      {action && (
        <span className="basis-full pl-6 md:basis-auto md:pl-0">{action}</span>
      )}
    </div>
  );
}
