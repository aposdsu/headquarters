"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { formatTime, parseTime } from "@/lib/times";
import { cn } from "@/lib/utils";
import { ESCAPE_CLOSES_LIST } from "./dialog";
import { fieldClass, fieldTap } from "./field";

// Time picker: a text field that takes typing ("2pm", "14:30") or a choice
// from a list of quarter-hours, as Google Calendar's does. Written to the
// WAI-ARIA combobox pattern. Times are minutes after midnight.

export type TimeOption = { minutes: number; label: string };

/** Every quarter-hour of the day, for a start time. */
export const QUARTER_HOURS: TimeOption[] = Array.from(
  { length: 96 },
  (_, i) => ({ minutes: i * 15, label: formatTime(i * 15) }),
);

/** In pixels, as the list's `w-[200px]`. */
const LIST_WIDTH = 200;

export function TimePicker({
  id,
  describedBy,
  label,
  value,
  onChange,
  onTypo,
  options = QUARTER_HOURS,
  error = false,
  className,
}: {
  id?: string;
  /** The id of its error. */
  describedBy?: string;
  /** The field's accessible name, such as "Start time". */
  label: string;
  value: number | null;
  onChange: (minutes: number) => void;
  /** Called with true when what's typed can't be read, false once it can. */
  onTypo?: (bad: boolean) => void;
  options?: TimeOption[];
  error?: boolean;
  className?: string;
}) {
  // What's typed, until it's read; otherwise the field shows the time it holds.
  const [typing, setTyping] = useState<string | null>(null);
  const text = typing ?? (value === null ? "" : formatTime(value));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Whether the list lines up with the field's right edge: it's wider than the
  // field, so near the window's right edge it would widen the page.
  const [fromRight, setFromRight] = useState(false);
  const listId = useId();
  const list = useRef<HTMLUListElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useKeptControl(field, {
    get: () => value,
    set: (kept) => {
      if (typeof kept === "number") onChange(kept);
    },
  });

  /** Opens the list at the time the field holds, and returns that row. */
  const show = () => {
    setOpen(true);
    const at = options.findIndex((o) => o.minutes === value);
    setActive(at);
    const left = field.current?.getBoundingClientRect().left ?? 0;
    setFromRight(left + LIST_WIDTH > document.documentElement.clientWidth);
    return at;
  };

  // The chosen (or highlighted) time is scrolled into view.
  useEffect(() => {
    if (!open) return;
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${Math.max(active, 0)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const read = () => {
    if (!text.trim()) {
      setTyping(null);
      onTypo?.(false);
      return;
    }
    const minutes = parseTime(text);
    if (minutes === null) {
      onTypo?.(true);
      return;
    }
    onTypo?.(false);
    setTyping(null);
    onChange(minutes);
  };

  const choose = (o: TimeOption) => {
    onTypo?.(false);
    setTyping(null);
    onChange(o.minutes);
    setOpen(false);
  };

  return (
    <div className={cn("relative", className)}>
      <label className={fieldTap}>
        <input
          ref={field}
          id={id}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            open && active >= 0 ? `${listId}-${active}` : undefined
          }
          aria-invalid={error || undefined}
          aria-describedby={describedBy}
          autoComplete="off"
          placeholder="Time"
          value={text}
          onChange={(e) => {
            setTyping(e.target.value);
            if (!open) show();
          }}
          // Over a wrong time's message, the list would hide why it's wrong.
          onFocus={() => !error && show()}
          onClick={() => !open && show()}
          onBlur={() => {
            setOpen(false);
            read();
          }}
          {...(open && ESCAPE_CLOSES_LIST)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              // Reopened, the list starts again from the time the field holds.
              const from = open ? active : show();
              const down = e.key === "ArrowDown";
              let to = from + (down ? 1 : -1);
              if (from < 0) {
                // No row is the field's time, such as 2:07 PM: go to the row
                // just after it, or just before it.
                const before = options.filter((o) => o.minutes < (value ?? 0));
                to = down ? before.length : before.length - 1;
              }
              setActive(Math.min(options.length - 1, Math.max(0, to)));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const typed = typing?.trim().toLowerCase();
              const highlighted = options[active];
              // A highlighted row wins unless another time has been typed.
              if (
                open &&
                highlighted &&
                (!typed ||
                  formatTime(highlighted.minutes).toLowerCase() === typed)
              ) {
                choose(highlighted);
              } else {
                read();
                setOpen(false);
              }
            }
          }}
          className={cn(
            fieldClass(error ? "error" : undefined),
            "tabular-nums",
          )}
        />
      </label>
      {open && options.length > 0 && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          // A list that scrolls is a Tab stop of its own, and this one closes
          // when its field loses focus, which would leave focus nowhere.
          tabIndex={-1}
          className={cn(
            "absolute top-full z-50 mt-1 max-h-[264px] w-50 overflow-y-auto rounded-md border border-border-default bg-popover p-1 text-popover-foreground shadow-overlay",
            fromRight ? "right-0" : "left-0",
          )}
        >
          {options.map((o, i) => (
            <li
              key={o.minutes}
              id={`${listId}-${i}`}
              data-index={i}
              role="option"
              aria-selected={i === active}
              // Keeps focus in the field, so choosing doesn't read the typing first.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(o)}
              className={cn(
                "flex min-h-10 cursor-default items-center rounded-md px-3 tabular-nums hover:bg-control-hover lg:min-h-8",
                i === active && "bg-control-hover",
              )}
            >
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
