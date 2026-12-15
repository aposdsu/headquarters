"use client";

import type { LucideIcon } from "lucide-react";
import { RadioGroup } from "radix-ui";
import { cn } from "@/lib/utils";

// DESIGN.md › Components › Segmented control, the icon-only view switch:
// a control-hover track, 36px segments on desktop and 44px on phones and
// tablets, the chosen one on canvas with a border. Announced as a radio
// group, each segment named by its aria-label.

export type Segment<V extends string> = {
  value: V;
  label: string;
  icon: LucideIcon;
};

export function IconSegmentedControl<V extends string>({
  label,
  value,
  segments,
  onChange,
}: {
  /** The group's accessible name. */
  label: string;
  value: V;
  segments: readonly Segment<V>[];
  onChange: (value: V) => void;
}) {
  return (
    <RadioGroup.Root
      aria-label={label}
      value={value}
      onValueChange={(v) => onChange(v as V)}
      orientation="horizontal"
      className="inline-flex shrink-0 rounded-md bg-control-hover"
    >
      {segments.map(({ value: v, label: name, icon: Icon }) => (
        <RadioGroup.Item
          key={v}
          value={v}
          aria-label={name}
          title={name}
          className={cn(
            "flex h-10 w-11 items-center justify-center rounded-md border border-transparent text-fg-muted lg:h-8 lg:w-9",
            "data-[state=checked]:border-border-field data-[state=checked]:bg-canvas dark:data-[state=checked]:border-fg-muted",
          )}
        >
          <Icon aria-hidden className="size-4" />
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
