"use client";

import type { LucideIcon } from "lucide-react";
import { RadioGroup } from "radix-ui";
import { cn } from "@/lib/utils";
import type { FieldControlProps } from "./field";

// Segmented control, the icon-only view switch:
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
            "relative flex h-9 w-11 items-center justify-center rounded-md border border-transparent text-fg-muted focus-visible:-outline-offset-2 md:h-10 lg:h-8 lg:w-9",
            // The tap area is 44px whatever its height: it starts inside the border.
            "before:absolute before:-inset-x-px before:-inset-y-[5px] md:before:-inset-y-[3px] lg:before:hidden",
            "data-[state=checked]:border-border-field data-[state=checked]:bg-canvas dark:data-[state=checked]:border-fg-muted",
          )}
        >
          <Icon aria-hidden className="size-4" />
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}

// A segment's own variant when it's the chosen one (Announcements' banner tone).
const TONE = {
  danger:
    "data-[state=checked]:bg-danger-muted data-[state=checked]:text-danger-fg dark:data-[state=checked]:border-danger-border",
  attention:
    "data-[state=checked]:bg-attention-muted data-[state=checked]:text-attention-fg dark:data-[state=checked]:border-attention-border",
  accent:
    "data-[state=checked]:bg-accent-muted data-[state=checked]:text-link dark:data-[state=checked]:border-accent-border",
};

/**
 * Segmented control in words: one choice from 2 to 4, segments sharing the
 * width (full width on phones, at most 320px wider up, or the whole width
 * at every size with `fill`). An empty value leaves every segment unselected,
 * for a choice nobody has made yet. A segment may lead with an icon.
 */
export function SegmentedControl<V extends string>({
  label,
  value,
  options,
  onChange,
  fill = false,
  disabled = false,
  ...field
}: Partial<FieldControlProps> & {
  /** The group's accessible name, usually its field's label. */
  label: string;
  value: V | "";
  options: readonly {
    value: V;
    label: string;
    icon?: LucideIcon;
    /** The chosen segment's variant: its muted background and text color. */
    tone?: keyof typeof TONE;
    /** This choice isn't available now. */
    disabled?: boolean;
  }[];
  onChange: (value: V) => void;
  /** Fills its container at every size, as in a dialog. */
  fill?: boolean;
  /** Shows the choice without letting it change. */
  disabled?: boolean;
}) {
  return (
    <div className={cn("@container w-full", !fill && "md:max-w-80")}>
      <RadioGroup.Root
        {...field}
        disabled={disabled}
        aria-label={label}
        value={value}
        onValueChange={(v) => onChange(v as V)}
        orientation="horizontal"
        className="flex w-full rounded-md bg-control-hover @max-[15.5rem]:flex-wrap @max-[15.5rem]:gap-y-2"
      >
        {options.map((o) => (
          <RadioGroup.Item
            key={o.value}
            value={o.value}
            disabled={o.disabled}
            className={cn(
              "focus-visible:-outline-offset-2 data-disabled:cursor-not-allowed data-disabled:opacity-50",
              "relative flex h-9 min-w-0 flex-1 items-center justify-center rounded-md border border-transparent px-2 text-base leading-6 text-fg-default md:h-10 lg:h-8 lg:text-sm lg:leading-5",
              // On the narrowest phones the padding gives way before the words.
              "@min-[15.5rem]:@max-[16.5rem]:px-0.5",
              // With larger text the words may not fit side by side: a segment
              // keeps its own width, and the next goes under it.
              "@max-[15.5rem]:h-auto @max-[15.5rem]:min-h-9 @max-[15.5rem]:min-w-fit @max-[15.5rem]:md:min-h-10 @max-[15.5rem]:lg:min-h-8",
              // A 44px tap area on phones around the 36px segment.
              "max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-1",
              "data-[state=checked]:border-border-field data-[state=checked]:font-semibold dark:data-[state=checked]:border-fg-muted",
              o.tone ? TONE[o.tone] : "data-[state=checked]:bg-canvas",
            )}
          >
            {o.icon && (
              <o.icon
                aria-hidden
                className="mr-1 size-4 shrink-0 text-fg-muted"
              />
            )}
            <span className="truncate @max-[15.5rem]:whitespace-normal">
              {o.label}
            </span>
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    </div>
  );
}
