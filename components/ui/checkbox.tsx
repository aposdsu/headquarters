"use client";

import { Check } from "lucide-react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

// shadcn/ui's Checkbox: 16px, 3px radius,
// `border-field`; checked is `accent-emphasis` with a white check. The whole
// row (box and label) is the tap target, 44px tall on touch screens.

export function CheckboxRow({
  checked,
  onCheckedChange,
  children,
  detail,
  disabled = false,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** The label. */
  children: ReactNode;
  /** A second line in small `fg-muted`. */
  detail?: ReactNode;
  /** Locked, as a setting HQ doesn't let anyone change. */
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex min-h-11 cursor-pointer items-center gap-2 lg:min-h-8",
        disabled && "cursor-not-allowed",
        className,
      )}
    >
      <CheckboxPrimitive.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onCheckedChange(value === true)}
        className="flex size-4 shrink-0 items-center justify-center rounded-[3px] border border-border-field bg-canvas disabled:opacity-50 data-[state=checked]:border-accent-emphasis data-[state=checked]:bg-accent-emphasis"
      >
        <CheckboxPrimitive.Indicator>
          <Check aria-hidden className="size-3 text-white" strokeWidth={2.5} />
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
      <span className="min-w-0 flex-1">
        {children}
        {detail && (
          <span className="block text-xs leading-[18px] text-fg-muted">
            {detail}
          </span>
        )}
      </span>
    </label>
  );
}
