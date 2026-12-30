"use client";

import { Check } from "lucide-react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";

// shadcn/ui's Checkbox: 16px, 3px radius,
// `border-field`; checked is `accent-emphasis` with a white check. The whole
// row (box and label) is the tap target, 44px tall on touch screens.

function Box({
  onCheckedChange,
  className,
  ...props
}: Omit<ComponentProps<typeof CheckboxPrimitive.Root>, "onCheckedChange"> & {
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <CheckboxPrimitive.Root
      onCheckedChange={(value) => onCheckedChange(value === true)}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-[3px] border border-border-field bg-canvas disabled:opacity-50 data-[state=checked]:border-accent-emphasis data-[state=checked]:bg-accent-emphasis",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator>
        <Check aria-hidden className="size-3 text-white" strokeWidth={2.5} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

/** A checkbox on its own, such as a table row's, with a 44px tap area. */
export function Checkbox({
  label,
  ...props
}: {
  /** Its accessible name. */
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  /** -1 where something else, such as a grid's arrow keys, moves to it. */
  tabIndex?: number;
}) {
  return (
    <Box
      aria-label={label}
      className="relative before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 lg:before:size-8"
      {...props}
    />
  );
}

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
  // The label alone names the box; the second line describes it.
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex min-h-11 cursor-pointer items-center gap-2 lg:min-h-8",
        disabled && "cursor-not-allowed",
        className,
      )}
    >
      <Box
        id={id}
        aria-labelledby={`${id}-label`}
        aria-describedby={detail ? `${id}-detail` : undefined}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
      <span className="min-w-0 flex-1">
        <span id={`${id}-label`}>{children}</span>
        {detail && (
          <span
            id={`${id}-detail`}
            className="block text-xs leading-4.5 text-fg-muted"
          >
            {detail}
          </span>
        )}
      </span>
    </label>
  );
}
