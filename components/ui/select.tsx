"use client";

import { Check, ChevronDown } from "lucide-react";
import { Select as SelectPrimitive } from "radix-ui";
import { Fragment, useRef } from "react";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { cn } from "@/lib/utils";
import { tapArea } from "./button";
import { fieldClass, wrapsValue, type FieldControlProps } from "./field";
import { TYPE } from "./type";

// shadcn/ui's Select: a field-shaped button that opens a list, each option's
// description under its name in the list. The field says the chosen option's
// description under itself (Field's `below`).

export type Option = {
  value: string;
  label: string;
  description?: string;
  /** What the closed select says, where that's less than its row in the list. */
  closed?: string;
  /** Listed but can't be chosen yet. */
  disabled?: boolean;
  /** A calendar's color, as its 10px dot before the name. */
  dot?: string;
  /** A divider above it, setting it and those after it apart. */
  dividerBefore?: boolean;
};

export function Select({
  value,
  onChange,
  options,
  error,
  placeholder,
  className,
  disabled,
  ...field
}: Partial<FieldControlProps> & {
  disabled?: boolean;
  /** For a select with no visible label. */
  "aria-label"?: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  error?: string;
  /** Shown while nothing is chosen (value ""). */
  placeholder?: string;
  className?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  useKeptControl(trigger, {
    choice: true,
    get: () => value,
    set: (kept) => {
      const option = options.find((o) => o.value === kept && !o.disabled);
      if (option) onChange(option.value);
    },
  });
  return (
    <SelectPrimitive.Root value={value} onValueChange={onChange}>
      <SelectPrimitive.Trigger
        ref={trigger}
        {...field}
        disabled={disabled}
        className={cn(
          fieldClass(error),
          wrapsValue,
          "disabled:cursor-not-allowed disabled:opacity-50",
          tapArea,
          "relative flex items-center justify-between gap-2 text-left data-[placeholder]:text-fg-muted",
          className,
        )}
      >
        <span className="min-w-0 wrap-anywhere">
          <SelectPrimitive.Value placeholder={placeholder}>
            {options.find((o) => o.value === value)?.closed}
          </SelectPrimitive.Value>
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown aria-hidden className="size-4 shrink-0 text-fg-muted" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          // Enter has chosen by now. Left alone, the same key press would also
          // press the first button of a dialog the choice opened, closing it.
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
          className="z-50 max-h-[var(--radix-select-content-available-height)] w-[var(--radix-select-trigger-width)] min-w-[200px] overflow-hidden rounded-md border border-border-default bg-canvas text-base leading-6 shadow-overlay lg:text-sm lg:leading-5"
        >
          <SelectPrimitive.Viewport className="p-1">
            {options.map((o) => (
              <Fragment key={o.value}>
                {o.dividerBefore && (
                  <SelectPrimitive.Separator className="-mx-1 my-1 h-px bg-border-muted" />
                )}
                <SelectPrimitive.Item
                  value={o.value}
                  disabled={o.disabled}
                  // Radix names an option by its first line alone. Without that,
                  // it's read with everything it shows, so a disabled one says why.
                  {...(o.description && { "aria-labelledby": undefined })}
                  className="relative flex cursor-default rounded-md py-2 pr-3 pl-8 outline-none select-none data-[disabled]:text-fg-muted data-[highlighted]:bg-control-hover"
                >
                  <SelectPrimitive.ItemIndicator className="absolute top-2.5 left-2">
                    <Check aria-hidden className="size-4" />
                  </SelectPrimitive.ItemIndicator>
                  <span className="flex flex-col">
                    <SelectPrimitive.ItemText>
                      {o.dot && (
                        <span
                          aria-hidden
                          className="mr-2 inline-block size-2.5 rounded-full"
                          style={{ backgroundColor: `var(--cal-${o.dot})` }}
                        />
                      )}
                      {o.label}
                    </SelectPrimitive.ItemText>
                    {o.description && (
                      <span className={cn("text-fg-muted", TYPE.small)}>
                        {o.description}
                      </span>
                    )}
                  </span>
                </SelectPrimitive.Item>
              </Fragment>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
