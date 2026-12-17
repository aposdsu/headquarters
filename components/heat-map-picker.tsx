"use client";

import { addDays, format, parse } from "date-fns";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  HeatLegend,
  hourLabel,
  RING,
  STEP,
  zoneNameOf,
} from "@/components/heat-map-parts";
import { WeekRow } from "@/components/heat-map-week-row";
import { Button } from "@/components/ui/button";
import {
  dragTo,
  slotMinutes,
  stretchOf,
  timesOf,
  windowStart,
  WINDOW,
  type Drag,
  type Stretch,
  type When,
} from "@/lib/find-a-time";
import { heatStep, SLOTS } from "@/lib/heat";
import { formatTime } from "@/lib/times";
import { DESKTOP, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";

// The free-time heat map on the event form's Find a time tab. The same map as
// the Free time page, with the event's time outlined on it: a click or a drag
// picks the time, and the outline moves and resizes like a spreadsheet's
// selection. Counts only, never who.

/** One half hour of the week: how many are free, or null once it has passed. */
export type PickerCell = { free: number | null };

export type PickerData = {
  /** The week's Sunday, "yyyy-MM-dd". */
  weekStart: string;
  connected: number;
  /** Sunday first, then 7:00 AM to 11:00 PM for each day. */
  cells: PickerCell[];
};

const parseDate = (date: string) => parse(date, "yyyy-MM-dd", new Date(0));

function weekText(weekStart: string) {
  const first = parseDate(weekStart);
  const last = addDays(first, 6);
  return `${format(first, "MMM d")} – ${format(last, first.getMonth() === last.getMonth() ? "d" : "MMM d")}`;
}

/**
 * The box the map lives in: its header, the week row, then the map or a
 * message. The week row changes the week in place.
 */
export function PickerBox({
  title,
  aside,
  weekStart,
  firstWeek,
  lastWeek,
  onWeek,
  children,
}: {
  title: string;
  aside?: ReactNode;
  weekStart: string;
  firstWeek: string;
  lastWeek: string;
  onWeek: (week: string) => void;
  children: ReactNode;
}) {
  const base = parseDate(weekStart);
  const week = (days: number) => format(addDays(base, days), "yyyy-MM-dd");
  return (
    <section
      aria-label={title}
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex items-baseline justify-between gap-4 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 className="text-base leading-6 font-semibold">{title}</h2>
        {aside && <p className="text-fg-muted">{aside}</p>}
      </div>
      <WeekRow
        range={weekText(weekStart)}
        onPrevious={() => onWeek(week(-7))}
        onNext={() => onWeek(week(7))}
        onThisWeek={() => onWeek(firstWeek)}
        onFirstWeek={weekStart <= firstWeek}
        onLastWeek={weekStart >= lastWeek}
      />
      {children}
    </section>
  );
}

/** The loading state's cells, in the grid's shape. */
export function PickerSkeleton() {
  return (
    <div
      aria-busy
      className="grid grid-cols-[44px_repeat(7,minmax(0,1fr))] gap-0.5 px-2 pt-2 pb-1 lg:grid-cols-[52px_repeat(7,minmax(0,1fr))]"
    >
      {Array.from({ length: 8 * 12 }, (_, i) => (
        <div
          key={i}
          aria-hidden
          className={cn(
            "h-[22px] animate-pulse rounded-[3px] bg-canvas-subtle motion-reduce:animate-none lg:h-[18px]",
            i % 8 === 0 && "bg-transparent",
          )}
        />
      ))}
    </div>
  );
}

const sameStretch = (a: Stretch | null, b: Stretch | null) =>
  a === b ||
  (!!a && !!b && a.day === b.day && a.from === b.from && a.to === b.to);

/** The map itself, with the legend under it. */
export function HeatMapPicker({
  data,
  timeZone,
  busy,
  start,
  end,
  allDay,
  onPick,
}: {
  data: PickerData;
  timeZone: string;
  /** New counts are on their way: the old ones stay, dimmed. */
  busy: boolean;
  start: When;
  end: When;
  allDay: boolean;
  /** The event's new date and times, when a click or a drag sets them. */
  onPick: (start: When, end: When) => void;
}) {
  const { weekStart, connected, cells } = data;
  const wide = useMedia(DESKTOP);
  const stretch = stretchOf(weekStart, start, end, allDay);

  // The rows a phone or tablet shows, worked out again whenever the week
  // changes, and left alone as the event moves so nothing shifts under a drag.
  const [rowsShown, setRowsShown] = useState({
    week: weekStart,
    from: windowStart(stretch),
  });
  if (rowsShown.week !== weekStart) {
    setRowsShown({ week: weekStart, from: windowStart(stretch) });
  }
  const [all, setAll] = useState(false);
  const everyRow = wide || all;
  const firstRow = everyRow ? 0 : rowsShown.from;
  const lastRow = everyRow ? SLOTS : rowsShown.from + WINDOW;
  const rows = Array.from(
    { length: lastRow - firstRow },
    (_, i) => firstRow + i,
  );

  const days = Array.from({ length: 7 }, (_, d) =>
    addDays(parseDate(weekStart), d),
  );

  // Dragging: what the pointer is doing, and the stretch it makes so far.
  const wrapper = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<Stretch | null>(null);
  const previewNow = useRef<Stretch | null>(null);
  const shown = preview ?? stretch;

  const past = useCallback(
    (day: number, slot: number) => cells[day * SLOTS + slot]?.free == null,
    [cells],
  );

  /** The cell nearest the pointer, so a drag that leaves the map still follows it. */
  function cellAt(x: number, y: number) {
    const root = wrapper.current;
    if (!root) return null;
    const nearest = (
      rects: { at: number; from: number; to: number }[],
      p: number,
    ) =>
      rects.reduce(
        (best, r) => {
          const gap = p < r.from ? r.from - p : p > r.to ? p - r.to : 0;
          return gap < best.gap ? { at: r.at, gap } : best;
        },
        { at: rects[0]?.at ?? 0, gap: Infinity },
      ).at;
    const along = (selector: string, axis: "x" | "y") =>
      [...root.querySelectorAll<HTMLElement>(selector)].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          at: Number(axis === "x" ? el.dataset.day : el.dataset.slot),
          from: axis === "x" ? r.left : r.top,
          to: axis === "x" ? r.right : r.bottom,
        };
      });
    return {
      day: nearest(along(`[data-slot="${firstRow}"]`, "x"), x),
      slot: nearest(along('[data-day="0"][data-slot]', "y"), y),
    };
  }

  function press(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || busy) return;
    const target = e.target as HTMLElement;
    const at = cellAt(e.clientX, e.clientY);
    if (!at) return;
    const edge = target.closest<HTMLElement>("[data-edge]")?.dataset.edge;
    let next: Drag | null = null;
    if (stretch && edge === "top") {
      next = { mode: "top", day: stretch.day, to: stretch.to };
    } else if (stretch && edge === "bottom") {
      next = { mode: "bottom", day: stretch.day, from: stretch.from };
    } else if (stretch && target.closest("[data-outline]")) {
      next = {
        mode: "move",
        offset: at.slot - stretch.from,
        length: stretch.to - stretch.from,
      };
    } else if (target.closest("[data-slot]") && !past(at.day, at.slot)) {
      next = { mode: "pick", day: at.day, anchor: at.slot };
    }
    if (!next) return;
    e.preventDefault();
    wrapper.current?.setPointerCapture(e.pointerId);
    drag.current = next;
    const first =
      next.mode === "pick" ? dragTo(next, at.day, at.slot) : stretch;
    previewNow.current = first;
    setPreview(first);
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    const at = cellAt(e.clientX, e.clientY);
    if (!at) return;
    const next = dragTo(drag.current, at.day, at.slot);
    // Past half hours can't be picked: the outline stays where it was.
    if (past(next.day, next.from) || sameStretch(next, previewNow.current)) {
      return;
    }
    previewNow.current = next;
    setPreview(next);
  }

  function release() {
    const mode = drag.current?.mode;
    const made = previewNow.current;
    drag.current = null;
    previewNow.current = null;
    setPreview(null);
    if (!mode || !made) return;
    // Pressing the outline and letting go without moving changes nothing.
    if (mode !== "pick" && sameStretch(made, stretch)) return;
    const times = timesOf(weekStart, made);
    onPick(times.start, times.end);
  }

  function cancel() {
    drag.current = null;
    previewNow.current = null;
    setPreview(null);
  }

  // The outline is drawn over the cells it covers, measured from them and
  // placed on the element itself, so a drag doesn't render twice.
  const outline = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = wrapper.current;
    const el = outline.current;
    if (!root || !el || !shown) return;
    const place = () => {
      const from = Math.max(shown.from, firstRow);
      const to = Math.min(shown.to, lastRow);
      const cell = (slot: number) =>
        root.querySelector<HTMLElement>(
          `[data-day="${shown.day}"][data-slot="${slot}"]`,
        );
      const a = from < to ? cell(from)?.getBoundingClientRect() : undefined;
      const b = from < to ? cell(to - 1)?.getBoundingClientRect() : undefined;
      if (!a || !b) {
        el.style.display = "none";
        return;
      }
      const origin = root.getBoundingClientRect();
      el.style.display = "";
      el.style.top = `${a.top - origin.top}px`;
      el.style.left = `${a.left - origin.left}px`;
      el.style.width = `${a.width}px`;
      el.style.height = `${b.bottom - a.top}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(root);
    return () => observer.disconnect();
  }, [shown, firstRow, lastRow, cells, wide, all]);

  return (
    <>
      <div
        ref={wrapper}
        onPointerDown={press}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={cancel}
        className={cn(
          "relative touch-none px-2 pt-2 pb-1 select-none",
          busy && "opacity-50",
        )}
        aria-busy={busy || undefined}
      >
        <table
          role="grid"
          className="w-full table-fixed border-separate border-spacing-0.5"
        >
          <caption className="sr-only">
            When they&apos;re free, {weekText(weekStart)}. Each cell is how many
            people are free in that half hour. Click or drag to pick the
            event&apos;s time.
          </caption>
          <colgroup>
            <col className="w-11 lg:w-[52px]" />
          </colgroup>
          <thead>
            <tr>
              <td />
              {days.map((d) => (
                <th
                  key={d.toISOString()}
                  scope="col"
                  className="pb-1.5 text-center text-xs leading-4 font-medium text-fg-muted"
                >
                  <span className="block lg:inline">{format(d, "EEE")}</span>
                  <span className="block text-[15px] leading-5 font-semibold text-fg-default lg:ml-[3px] lg:inline lg:text-xs">
                    {format(d, "d")}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((slot) => (
              <tr key={slot}>
                <th
                  scope="row"
                  className="pr-1 text-right text-xs leading-[22px] font-medium whitespace-nowrap text-fg-muted lg:pr-2 lg:leading-[18px]"
                >
                  {slot % 2 === 0 ? (
                    hourLabel(slot)
                  ) : (
                    <span className="sr-only">
                      {hourLabel(slot).replace(" ", ":30 ")}
                    </span>
                  )}
                </th>
                {days.map((d, day) => {
                  const count = cells[day * SLOTS + slot]?.free;
                  const gone = count == null;
                  const inside =
                    !!shown &&
                    shown.day === day &&
                    slot >= shown.from &&
                    slot < shown.to;
                  return (
                    <td
                      key={day}
                      role="gridcell"
                      data-day={day}
                      data-slot={slot}
                      aria-selected={inside}
                      aria-disabled={gone || undefined}
                      className={cn(
                        "h-[22px] rounded-[3px] text-center text-xs leading-[22px] font-medium tabular-nums lg:h-[18px] lg:leading-[18px]",
                        gone ? "cursor-default" : "cursor-crosshair",
                        !gone && STEP[heatStep(count, connected)],
                        !gone && RING,
                      )}
                    >
                      {!gone && (
                        <>
                          <span className="sr-only">
                            {format(d, "EEEE, MMMM d")},{" "}
                            {formatTime(slotMinutes(slot))}: {count} of{" "}
                            {connected} free
                          </span>
                          <span aria-hidden>{count}</span>
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>

        {shown && (
          <div
            ref={outline}
            data-outline
            data-day={shown.day}
            data-from={shown.from}
            data-to={shown.to}
            aria-hidden
            style={{ display: "none" }}
            className={cn(
              "absolute z-[1] rounded-[5px] outline-2 outline-offset-[3px] outline-accent-emphasis",
              preview ? "cursor-grabbing" : "cursor-grab",
            )}
          >
            {shown.from >= firstRow && <Edge side="top" />}
            {shown.to <= lastRow && <Edge side="bottom" />}
          </div>
        )}
      </div>

      {!wide && (
        <div className="px-4 py-2">
          <Button size="small" onClick={() => setAll((v) => !v)}>
            {all ? "Show fewer hours" : "Show all hours"}
          </Button>
        </div>
      )}
      <HeatLegend zoneName={zoneNameOf(timeZone)} />
    </>
  );
}

/**
 * The outline's top or bottom edge: a 10px area to press, centred on the
 * edge of its cells, with the grip on the outline's line.
 */
function Edge({ side }: { side: "top" | "bottom" }) {
  return (
    <div
      data-edge={side}
      className={cn(
        "absolute inset-x-0 h-2.5 cursor-ns-resize",
        side === "top" ? "-top-[5px]" : "-bottom-[5px]",
      )}
    >
      <i
        className={cn(
          "absolute left-1/2 h-1 w-4 -translate-x-1/2 rounded-full bg-accent-emphasis",
          side === "top" ? "-top-px" : "-bottom-px",
        )}
      />
    </div>
  );
}
