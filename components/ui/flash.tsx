import { Check, CircleAlert, Info, type LucideIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";

// Flash (shadcn's Alert): a bordered notice on the
// variant's muted background with its icon, and an optional action. The action
// sits on the right while the text beside it keeps 240px (its flex basis), and
// wraps under the text otherwise, so the flash's own width decides.

const VARIANT: Record<
  "info" | "attention" | "danger" | "success",
  { box: string; icon: string; Icon: LucideIcon }
> = {
  // Info has no -fg of its own, so its icon is the link color.
  info: {
    box: "border-accent-border bg-accent-muted",
    icon: "text-link",
    Icon: Info,
  },
  attention: {
    box: "border-attention-border bg-attention-muted",
    icon: "text-attention-fg",
    Icon: CircleAlert,
  },
  danger: {
    box: "border-danger-border bg-danger-muted",
    icon: "text-danger-fg",
    Icon: CircleAlert,
  },
  success: {
    box: "border-success-border bg-success-muted",
    icon: "text-success-fg",
    Icon: Check,
  },
};

export function Flash({
  variant,
  children,
  action,
  className,
  icon: OwnIcon,
  id,
  ref,
  tabIndex,
}: {
  variant: keyof typeof VARIANT;
  /** In place of the variant's icon, as a held spot's clock. */
  icon?: LucideIcon;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
  id?: string;
  /** With `tabIndex={-1}`, to move focus to it, so all of it is read out. */
  ref?: Ref<HTMLDivElement>;
  tabIndex?: number;
}) {
  const { box, icon, Icon: VariantIcon } = VARIANT[variant];
  const Icon = OwnIcon ?? VariantIcon;
  return (
    <div
      id={id}
      ref={ref}
      tabIndex={tabIndex}
      role={variant === "danger" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-md border py-3 pr-4 pl-10",
        box,
        className,
      )}
    >
      <div className="relative min-w-0 flex-[1_1_240px]">
        {/* One line tall, so the icon is level with the text's first line. */}
        <span className="absolute top-0 -left-6 flex h-lh items-center">
          <Icon aria-hidden className={cn("size-4", icon)} />
        </span>
        {children}
      </div>
      {action && <div className="flex max-w-full gap-2">{action}</div>}
    </div>
  );
}
