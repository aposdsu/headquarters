"use client";

import {
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "@/components/ui/button";
import {
  COLUMN_MAX,
  COLUMN_MIN,
  COLUMN_NORMAL,
  fitColumns,
  type ColumnsFit,
} from "@/lib/events-columns";
import { SUMMARY_COOKIE, setCookie } from "@/lib/events-cookies";
import { toast } from "sonner";
import { cn, failedText } from "@/lib/utils";

// Desktop's two columns beside the calendar: the filters on the left and the
// sign-ups and free time on the right. The buttons that hide them sit in the
// page header, outside the calendar, so the two share the choices through this
// context.

type Side = "filters" | "summary";

type Columns = {
  hidden: Record<Side, boolean>;
  toggle: (side: Side) => void;
  /** The widths the columns are drawn at, and null where one isn't drawn. */
  fit: ColumnsFit;
  /** The widths the member asked for, which a narrow window draws narrower. */
  widths: Record<Side, number>;
  /** Whether the window has room for each column, shown or not. */
  room: Record<Side, boolean>;
  /** The row that holds the columns and the calendar, measured by the calendar. */
  setRoom: (room: number) => void;
  setWidth: (
    side: Side,
    width: number,
    keep: boolean,
    settle?: boolean,
  ) => void;
  /** How many filters are on, for the button that brings the column back. */
  filtersOn: number;
  setFiltersOn: (count: number) => void;
  /** The right column's popover, where there's no room for the column. */
  summaryOpen: boolean;
  setSummaryOpen: (open: boolean) => void;
  summaryButton: RefObject<HTMLButtonElement | null>;
};

const ColumnsContext = createContext<Columns | null>(null);

type Saved = {
  filtersHidden: boolean;
  filtersWidth: number;
  summaryWidth: number;
};

/**
 * Saves the sidebars' state. `keepalive` lets the request finish after the
 * page is gone, as it is when the member reloads right after a click.
 */
const sendChoices = (value: Saved) =>
  fetch("/api/events/sidebars", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
    keepalive: true,
    signal: AbortSignal.timeout(15_000),
  });

/** The save in flight, so the next one goes after it and the last one stands. */
let inFlight: Promise<unknown> = Promise.resolve();
/** The newest state not yet sent; an older one still waiting is skipped for it. */
let unsent: Saved | null = null;

/** Saves the sidebars' state, and says so when it couldn't be. */
const saveChoices = (value: Saved) => {
  unsent = value;
  const done = inFlight.then(async () => {
    if (unsent !== value) return;
    unsent = null;
    try {
      const response = await sendChoices(value);
      const result = (await response.json()) as { ok: boolean };
      if (!result.ok) throw new Error("refused");
    } catch (error) {
      toast.error(failedText(error, "Couldn't save the sidebars."));
    }
  });
  inFlight = done;
  return done;
};

const saved = (filtersHidden: boolean, widths: Record<Side, number>) => ({
  filtersHidden,
  filtersWidth: widths.filters,
  summaryWidth: widths.summary,
});

export function SummaryProvider({
  hidden: summaryHidden,
  filtersHidden = false,
  widths: initialWidths = { filters: COLUMN_NORMAL, summary: COLUMN_NORMAL },
  children,
}: {
  /** The right column of sign-ups and free time. */
  hidden: boolean;
  filtersHidden?: boolean;
  widths?: Record<Side, number>;
  children: ReactNode;
}) {
  const [hidden, setHidden] = useState({
    summary: summaryHidden,
    filters: filtersHidden,
  });
  const [widths, setWidths] = useState(initialWidths);
  const saving = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** A width change waiting out the delay before it is saved. */
  const waiting = useRef<Saved | null>(null);
  const [room, setRoom] = useState<number | null>(null);
  const [filtersOn, setFiltersOn] = useState(0);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const summaryButton = useRef<HTMLButtonElement>(null);
  const fit = fitColumns({
    room,
    filters: hidden.filters ? null : widths.filters,
    summary: hidden.summary ? null : widths.summary,
  });
  const probe = fitColumns({
    room,
    filters: hidden.filters ? null : widths.filters,
    summary: COLUMN_NORMAL,
  });
  const fits = {
    filters: !fitColumns({ room, filters: COLUMN_NORMAL, summary: null })
      .filtersGaveWay,
    summary: !probe.summaryGaveWay,
  };
  const toggle = (side: Side) => {
    const next = { ...hidden, [side]: !hidden[side] };
    if (side === "summary")
      setCookie(SUMMARY_COOKIE, hidden.summary ? "shown" : "hidden");
    else {
      // The hidden choice goes with any width still waiting to be saved.
      clearTimeout(saving.current);
      waiting.current = null;
      void saveChoices(saved(next.filters, widths));
    }
    setHidden(next);
    setSummaryOpen(false);
  };
  /**
   * The widths kept are the widths drawn. With both columns shown, the one
   * being resized takes what it needs from the other, down to the least; kept
   * as asked, the two would be drawn narrower than saved and a key press could
   * do nothing on screen.
   */
  const settled = (side: Side, width: number): Record<Side, number> => {
    const asked = { ...widths, [side]: width };
    const drawn = fitColumns({
      room,
      filters: hidden.filters ? null : asked.filters,
      summary: hidden.summary ? null : asked.summary,
    });
    const other = side === "filters" ? "summary" : "filters";
    const mine = drawn[side];
    const theirs = drawn[other];
    if (mine !== null && theirs !== null && width > mine) {
      const total = mine + theirs;
      const taken = Math.min(width, total - COLUMN_MIN);
      return { ...asked, [side]: taken, [other]: total - taken };
    }
    return {
      filters: drawn.filters ?? asked.filters,
      summary: drawn.summary ?? asked.summary,
    };
  };
  const setWidth = (
    side: Side,
    width: number,
    keep: boolean,
    settle = false,
  ) => {
    const rounded = Math.round(width);
    const next = settle
      ? settled(side, rounded)
      : { ...widths, [side]: rounded };
    setWidths(next);
    if (!keep) return;
    // Held arrow keys save once they stop, not on every press.
    clearTimeout(saving.current);
    waiting.current = saved(hidden.filters, next);
    saving.current = setTimeout(() => {
      const value = waiting.current;
      waiting.current = null;
      if (value) void saveChoices(value);
    }, 400);
  };
  // A width still waiting is saved as the page goes away.
  useEffect(() => {
    const flush = () => {
      clearTimeout(saving.current);
      const value = waiting.current ?? unsent;
      waiting.current = null;
      unsent = null;
      if (value) void sendChoices(value).catch(() => undefined);
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);
  return (
    <ColumnsContext
      value={{
        hidden,
        toggle,
        fit,
        widths,
        room: fits,
        setRoom,
        setWidth,
        filtersOn,
        setFiltersOn,
        summaryOpen,
        setSummaryOpen,
        summaryButton,
      }}
    >
      {children}
    </ColumnsContext>
  );
}

export function useColumns() {
  const columns = useContext(ColumnsContext);
  if (!columns) throw new Error("Put this inside SummaryProvider.");
  return columns;
}

/** Whether the sign-ups column is hidden by choice. */
export const useSummary = () => {
  const { hidden } = useColumns();
  return { hidden: hidden.summary };
};

/**
 * "Hide sign-ups and free time" / "Show sign-ups and free time", desktop only.
 * Without calendar reading the column holds only Your sign-ups, so it says
 * "Hide your sign-ups" / "Show your sign-ups". Where the window has no room for
 * the column, the button opens it as a popover.
 */
export function SummaryToggle({ reading }: { reading: boolean }) {
  const { hidden, toggle, room, summaryOpen, setSummaryOpen, summaryButton } =
    useColumns();
  const what = reading ? "sign-ups and free time" : "your sign-ups";
  const gaveWay = !room.summary;
  const isHidden = hidden.summary || gaveWay;
  return (
    <Button
      ref={summaryButton}
      className="hidden lg:inline-flex"
      aria-haspopup={gaveWay ? "dialog" : undefined}
      aria-expanded={gaveWay ? summaryOpen : undefined}
      onClick={() =>
        gaveWay ? setSummaryOpen(!summaryOpen) : toggle("summary")
      }
    >
      {isHidden ? (
        <PanelRightOpen aria-hidden />
      ) : (
        <PanelRightClose aria-hidden />
      )}
      {isHidden ? `Show ${what}` : `Hide ${what}`}
    </Button>
  );
}

/**
 * "Hide filters" / "Show filters", desktop only. Hidden with something on, it
 * carries the count, as the Filter button does.
 */
export function FiltersToggle() {
  const { hidden, toggle, room, filtersOn } = useColumns();
  if (!room.filters) return null;
  const count = hidden.filters ? filtersOn : 0;
  return (
    <Button
      className="hidden lg:inline-flex"
      aria-label={count > 0 ? `Show filters, ${count} on` : undefined}
      onClick={() => toggle("filters")}
    >
      {hidden.filters ? (
        <PanelLeftOpen aria-hidden />
      ) : (
        <PanelLeftClose aria-hidden />
      )}
      {hidden.filters ? "Show filters" : "Hide filters"}
      {count > 0 && <span className="tabular-nums"> {count}</span>}
    </Button>
  );
}

const STEP = 16;
const BIG_STEP = 48;

/**
 * A column's edge beside the calendar: dragged or moved by the arrow keys to
 * change the column's width, and double-clicked to put the normal width back.
 * `grows` is the direction of the arrow key that makes the column wider.
 */
export function ResizeEdge({ side, label }: { side: Side; label: string }) {
  const { fit, widths, setWidth } = useColumns();
  const width = side === "filters" ? fit.filters : fit.summary;
  const most = side === "filters" ? fit.filtersMax : fit.summaryMax;
  const drag = useRef<{ x: number; width: number; last: number } | null>(null);
  if (width === null) return null;
  // The filters' edge is on their right, so moving it right widens them.
  const sign = side === "filters" ? 1 : -1;
  // The widths kept are the widths drawn (see settled), so a key press always
  // moves what is on screen. Widening stops once the window can't draw the
  // column any wider; narrowing starts from what is drawn.
  const asked = widths[side];
  const squeezed = width < asked;
  /** `reset` puts the normal width back, whatever the window can draw. */
  const set = (next: number, save = true, reset = false) => {
    const widening = next > asked && !reset;
    // Widening more than the window can draw changes nothing on screen.
    if (widening && squeezed && width >= most) return;
    const limited =
      widening && !squeezed ? Math.max(asked, Math.min(next, most)) : next;
    const clamped = Math.min(COLUMN_MAX, Math.max(COLUMN_MIN, limited));
    if (drag.current) drag.current.last = clamped;
    setWidth(side, clamped, save, !reset);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? BIG_STEP : STEP;
    // Narrowing starts from what is drawn, so it moves the column at once.
    const by = (delta: number) => (delta < 0 ? width : asked) + delta;
    if (e.key === "ArrowRight") set(by(sign * step));
    else if (e.key === "ArrowLeft") set(by(-sign * step));
    else if (e.key === "Home") set(COLUMN_MIN);
    else if (e.key === "End") set(squeezed ? most : COLUMN_MAX);
    else if (e.key === "Enter") set(COLUMN_NORMAL, true, true);
    else return;
    e.preventDefault();
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, width: asked, last: asked };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current)
      set(drag.current.width + sign * (e.clientX - drag.current.x), false);
  };
  const onPointerUp = () => {
    if (!drag.current) return;
    const { last } = drag.current;
    drag.current = null;
    set(last);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={COLUMN_MIN}
      aria-valuemax={most}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => set(COLUMN_NORMAL, true, true)}
      className={cn(
        "group absolute inset-y-0 z-10 hidden w-2 cursor-col-resize touch-none items-stretch justify-center focus-inside select-none lg:flex",
        side === "filters" ? "-right-1" : "-left-1",
      )}
    >
      <span className="w-px bg-border-default group-hover:w-0.5 group-hover:bg-accent-emphasis group-active:w-0.5 group-active:bg-accent-emphasis" />
    </div>
  );
}
