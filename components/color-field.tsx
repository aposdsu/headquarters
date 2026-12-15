"use client";

import { Check } from "lucide-react";
import { RadioGroup } from "radix-ui";
import {
  COLOR_NAMES,
  SWATCH_ORDER,
  type RequirementColor,
} from "@/lib/requirement-colors";
import { cn } from "@/lib/utils";
import { TYPE } from "./ui/type";

// DESIGN.md › Colors › Requirement and calendar colors › The "Color" field:
// the eight swatches as a radio group, in one row of eight on tablet and
// desktop and two rows of four on phones. Arrow keys move between them.

export function ColorField({
  value,
  onChange,
  hint,
}: {
  value: RequirementColor;
  onChange: (color: RequirementColor) => void;
  hint: string;
}) {
  return (
    <div>
      <p id="color-label" className="font-semibold">
        Color
      </p>
      <p id="color-hint" className={cn("mt-1 text-fg-muted", TYPE.small)}>
        {hint}
      </p>
      <RadioGroup.Root
        value={value}
        onValueChange={(v) => onChange(v as RequirementColor)}
        aria-labelledby="color-label"
        aria-describedby="color-hint"
        orientation="horizontal"
        loop
        className="mt-2 grid w-fit grid-cols-4 gap-3 md:flex lg:gap-2"
      >
        {SWATCH_ORDER.map((color) => (
          <RadioGroup.Item
            key={color}
            value={color}
            aria-label={COLOR_NAMES[color]}
            className={cn(
              "relative flex size-8 items-center justify-center rounded-full lg:size-6",
              // A 44px tap area on touch screens.
              "before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 lg:before:hidden pointer-coarse:before:block",
              "data-[state=checked]:ring-2 data-[state=checked]:ring-fg-default data-[state=checked]:ring-offset-2 data-[state=checked]:ring-offset-canvas",
            )}
            style={{ backgroundColor: `var(--cal-${color})` }}
          >
            <RadioGroup.Indicator>
              <Check
                aria-hidden
                strokeWidth={3}
                className="size-3 text-white"
              />
            </RadioGroup.Indicator>
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    </div>
  );
}
