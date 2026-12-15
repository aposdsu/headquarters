"use client";

import { Check, ChevronDown } from "lucide-react";
import { Select as SelectPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";
import { fieldClass, type FieldControlProps } from "./field";
import { TYPE } from "./type";

// shadcn/ui's Select, styled from DESIGN.md › Components › Fields and Which
// control to use: a field-shaped button that opens a list, each option's
// description under its name in the list. The field says the chosen option's
// description under itself (Field's `below`).

export type Option = { value: string; label: string; description?: string };

export function Select({
  value,
  onChange,
  options,
  error,
  className,
  ...field
}: Partial<FieldControlProps> & {
  /** For a select with no visible label. */
  "aria-label"?: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  error?: string;
  className?: string;
}) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onChange}>
      <SelectPrimitive.Trigger
        {...field}
        className={cn(
          fieldClass(error),
          "flex items-center justify-between gap-2 text-left",
          className,
        )}
      >
        <SelectPrimitive.Value />
        <SelectPrimitive.Icon asChild>
          <ChevronDown aria-hidden className="size-4 shrink-0 text-fg-muted" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="z-50 max-h-[var(--radix-select-content-available-height)] w-[var(--radix-select-trigger-width)] min-w-[200px] overflow-hidden rounded-md border border-border-default bg-canvas text-base leading-6 shadow-overlay lg:text-sm lg:leading-5"
        >
          <SelectPrimitive.Viewport className="p-1">
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                className="relative flex cursor-default rounded-md py-2 pr-3 pl-8 outline-none select-none data-[highlighted]:bg-control-hover"
              >
                <SelectPrimitive.ItemIndicator className="absolute top-2.5 left-2">
                  <Check aria-hidden className="size-4" />
                </SelectPrimitive.ItemIndicator>
                <span className="flex flex-col">
                  <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                  {o.description && (
                    <span className={cn("text-fg-muted", TYPE.small)}>
                      {o.description}
                    </span>
                  )}
                </span>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
