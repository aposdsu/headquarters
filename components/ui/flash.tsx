import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// DESIGN.md › Components › Flash (shadcn's Alert): a bordered notice on the
// variant's muted background with its icon, and an optional action.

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

export function Flash({
  variant,
  children,
  action,
  className,
}: {
  variant: keyof typeof VARIANT;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={variant === "danger" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-md border px-4 py-3",
        VARIANT[variant].box,
        className,
      )}
    >
      <CircleAlert
        aria-hidden
        className={cn("size-4 shrink-0", VARIANT[variant].icon)}
      />
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}
