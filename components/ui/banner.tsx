import { CircleAlert, X, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

// Banner: a strip for something that concerns the
// whole chapter, such as an admin warning (Google disconnected) or an
// announcement's banner. It takes the flash's variant colors, has no radius
// and a border on its bottom only, and runs through the page padding. Admin
// warnings have no x: they stay until what they warn about is fixed. An
// announcement's banner has the x and, with several, its paging. The link
// and the paging go to their own lines on phones.

const VARIANT = {
  attention: {
    box: "border-attention-border bg-attention-muted",
    icon: "text-attention-fg",
  },
  danger: {
    box: "border-danger-border bg-danger-muted",
    icon: "text-danger-fg",
  },
  // The info flash's colors, which have no -fg of their own.
  info: {
    box: "border-accent-border bg-accent-muted",
    icon: "text-link",
  },
};

export function Banner({
  variant = "attention",
  icon: Icon = CircleAlert,
  children,
  action,
  paging,
  onDismiss,
  className,
}: {
  variant?: keyof typeof VARIANT;
  /** The 16px icon before the text; an announcement's is a megaphone. */
  icon?: LucideIcon;
  /** The text, with its lead in a <strong>. */
  children: ReactNode;
  /** The link after the text ("Choose a treasurer"). */
  action?: ReactNode;
  /** Previous, "1 of 3" and Next, before the x. */
  paging?: ReactNode;
  /** Shows the x, which closes the banner. */
  onDismiss?: () => void;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "-mx-4 flex min-h-10 flex-wrap items-start gap-x-2 gap-y-1 border-b px-3 py-3 md:-mx-6 md:flex-nowrap md:items-center md:px-6 md:py-1 lg:-mx-4 lg:px-4",
        VARIANT[variant].box,
        className,
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "order-1 mt-0.5 size-4 shrink-0 md:mt-0",
          VARIANT[variant].icon,
        )}
      />
      <span className="order-2 min-w-0 flex-1 wrap-anywhere md:flex-initial [&_strong]:font-semibold">
        {children}
      </span>
      {action && (
        <span className="order-4 basis-full pl-6 md:order-3 md:shrink-0 md:basis-auto md:pl-0">
          {action}
        </span>
      )}
      {paging && (
        <span className="order-5 flex basis-full items-center gap-2 pl-6 md:order-4 md:ml-auto md:shrink-0 md:basis-auto md:pl-0">
          {paging}
        </span>
      )}
      {onDismiss && (
        <Button
          variant="invisible"
          size="icon"
          aria-label="Dismiss"
          onClick={onDismiss}
          className={cn(
            "order-3 -my-2 -mr-2 shrink-0 md:order-5 md:-my-1 md:mr-0 lg:size-8",
            !paging && "md:ml-auto",
          )}
        >
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}
