"use client";

import { RadioGroup as RadioPrimitive } from "radix-ui";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TYPE } from "./type";

// shadcn/ui's RadioGroup: a 16px circle with the checkbox's colors; a chosen
// one is a 5px accent ring around a 6px white centre, 8px from its label.
// Options sit 12px apart, each with an optional second line in small
// `fg-muted`. The whole row is the tap target.

export function RadioGroup<T extends string>({
  label,
  value,
  onChange,
  options,
  hideLabel = false,
}: {
  /** The group's name, which a dialog's own title may already say. */
  hideLabel?: boolean;
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: ReactNode; hint?: string }[];
}) {
  const id = useId();
  return (
    <fieldset>
      <legend
        id={`${id}-label`}
        className={hideLabel ? "sr-only" : "font-semibold"}
      >
        {label}
      </legend>
      <RadioPrimitive.Root
        aria-labelledby={`${id}-label`}
        value={value}
        onValueChange={(v) => onChange(v as T)}
        className={cn("flex flex-col gap-3", !hideLabel && "mt-2")}
      >
        {options.map((o) => (
          <label
            key={o.value}
            className="flex min-h-11 cursor-pointer items-start gap-2 md:min-h-0"
          >
            <RadioPrimitive.Item
              value={o.value}
              aria-describedby={o.hint ? `${id}-${o.value}` : undefined}
              className="mt-[3px] size-4 shrink-0 rounded-full border border-border-field bg-canvas data-[state=checked]:border-[5px] data-[state=checked]:border-accent-emphasis data-[state=checked]:bg-white lg:mt-0.5"
            />
            <span>
              <span className="block">{o.label}</span>
              {o.hint && (
                <span
                  id={`${id}-${o.value}`}
                  className={cn("block text-fg-muted", TYPE.small)}
                >
                  {o.hint}
                </span>
              )}
            </span>
          </label>
        ))}
      </RadioPrimitive.Root>
    </fieldset>
  );
}
