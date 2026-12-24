"use client";

import {
  addDays,
  addMonths,
  endOfMonth,
  format,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { tapArea } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { wrapsValue } from "./field";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

// Date picker: a text-field-shaped button that opens
// a month calendar, HQ's own (not shadcn's Calendar, which needs
// react-day-picker). Dates are "yyyy-mm-dd" strings, so no time zone is
// involved; `today` is the chapter's today.

const KEY = "yyyy-MM-dd";

function parse(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** Whether a date is written with its year: when it isn't in the chapter's this year. */
export const showsYear = (value: string, today: string) =>
  value !== "" && value.slice(0, 4) !== today.slice(0, 4);

/** Previous and Next month, 32px at every width. */
const arrow = cn(
  "relative flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-control-hover",
  tapArea,
);

export function DatePicker({
  id,
  describedBy,
  label,
  value,
  onChange,
  today,
  className,
}: {
  id?: string;
  /** The id of its error. */
  describedBy?: string;
  /** What the date is, such as "From". */
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** The chapter's today, "yyyy-mm-dd". */
  today: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const chosen = parse(value);
  const day = chosen && format(chosen, "EEE, MMM d");
  const year = chosen && showsYear(value, today) && value.slice(0, 4);
  // A field simply called "Date" isn't announced as "Date date".
  const what = label === "Date" ? label : `${label} date`;
  const [month, setMonth] = useState(() =>
    startOfMonth(chosen ?? parse(today) ?? new Date()),
  );
  const [focused, setFocused] = useState<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLButtonElement>(null);
  useKeptControl(field, {
    label: what,
    get: () => value,
    set: (kept) => onChange(String(kept)),
  });

  // Opening shows the chosen day's month, with that day (or today) focusable.
  const show = (next: boolean) => {
    setOpen(next);
    if (next) {
      const start = chosen ?? parse(today) ?? new Date();
      setMonth(startOfMonth(start));
      setFocused(format(start, KEY));
    }
  };

  // After a key moves the focused day, move real focus to its button.
  useEffect(() => {
    if (!open || !focused) return;
    grid.current
      ?.querySelector<HTMLButtonElement>(`[data-day="${focused}"]`)
      ?.focus();
  }, [open, focused, month]);

  const first = startOfWeek(month);
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const lastRow = days.slice(35).every((d) => d > endOfMonth(month)) ? 35 : 42;

  const move = (to: Date) => {
    setMonth(startOfMonth(to));
    setFocused(format(to, KEY));
  };

  return (
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger
        ref={field}
        id={id}
        aria-describedby={describedBy}
        aria-label={[what, day, year].filter(Boolean).join(", ")}
        className={cn(
          "relative flex h-9 w-full items-center rounded-md border border-border-field bg-canvas px-3 text-left whitespace-nowrap md:h-10 lg:h-8",
          tapArea,
          // Where the year doesn't fit beside the day, it goes under it.
          year && cn(wrapsValue, "whitespace-normal"),
          !chosen && "text-fg-muted",
          className,
        )}
      >
        {day ? [day, year].filter(Boolean).join(", ") : "Date"}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        // No exit animation: choosing a day closes it at once, so the next key
        // press (Escape, for the panel it sits in) reaches that panel.
        className="w-[280px] p-3 data-[state=closed]:animate-none!"
      >
        <div className="mb-2 flex items-center justify-between">
          <div aria-live="polite" className="font-semibold">
            {format(month, "MMMM yyyy")}
          </div>
          {/* Far enough apart that their tap areas don't overlap. */}
          <div className="flex gap-3">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => move(addMonths(month, -1))}
              className={arrow}
            >
              <ChevronLeft aria-hidden className="size-4" />
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => move(addMonths(month, 1))}
              className={arrow}
            >
              <ChevronRight aria-hidden className="size-4" />
            </button>
          </div>
        </div>
        <div ref={grid} role="group" aria-label={format(month, "MMMM yyyy")}>
          <div className="grid grid-cols-7 gap-0.5">
            {days.slice(0, 7).map((d) => (
              <div
                key={format(d, "EEE")}
                title={format(d, "EEEE")}
                className="flex h-7 items-center justify-center text-xs font-semibold text-fg-muted"
              >
                {format(d, "EEEEE")}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {days.slice(0, lastRow).map((d) => {
              const key = format(d, KEY);
              const isChosen = key === value;
              const inMonth = d.getMonth() === month.getMonth();
              return (
                <button
                  key={key}
                  type="button"
                  data-day={key}
                  aria-label={format(d, "EEE, MMM d")}
                  aria-pressed={isChosen}
                  tabIndex={key === focused ? 0 : -1}
                  onClick={() => {
                    onChange(isChosen ? "" : key);
                    setOpen(false);
                  }}
                  onKeyDown={(e) => {
                    const step = {
                      ArrowLeft: addDays(d, -1),
                      ArrowRight: addDays(d, 1),
                      ArrowUp: addDays(d, -7),
                      ArrowDown: addDays(d, 7),
                      PageUp: addMonths(d, -1),
                      PageDown: addMonths(d, 1),
                    }[e.key];
                    if (!step) return;
                    e.preventDefault();
                    move(step);
                  }}
                  className={cn(
                    "flex h-10 items-center justify-center rounded-full text-xs tabular-nums hover:bg-control-hover lg:h-8",
                    !inMonth && "text-fg-muted",
                    key === today &&
                      !isChosen &&
                      "font-semibold text-link ring-1 ring-accent-emphasis",
                    isChosen &&
                      "bg-accent-emphasis font-semibold text-white hover:bg-accent-emphasis",
                  )}
                >
                  {d.getDate()}
                </button>
              );
            })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
