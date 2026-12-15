"use client";

import {
  createContext,
  use,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { cn } from "@/lib/utils";

// The bell's badge (DESIGN.md › Components › Bell and notifications): the
// number of notifications that are new, "99+" over 99, nothing when none.

/** The bell's name for screen readers and its tooltip. */
export function bellLabel(count: number): string {
  return count > 0
    ? `Notifications, ${count > 99 ? "99+" : count} new`
    : "Notifications";
}

/**
 * The badge over the bell's top right corner. `ring` is the color of what
 * it sits on, so it stays clear of the icon. A dot in the collapsed strip.
 */
export function BellBadge({
  count,
  ring,
  dot = false,
}: {
  count: number;
  ring: "canvas" | "canvas-subtle";
  dot?: boolean;
}) {
  if (count <= 0) return null;
  const ringClass = ring === "canvas" ? "ring-canvas" : "ring-canvas-subtle";
  if (dot) {
    return (
      <span
        aria-hidden
        className={cn(
          "absolute top-1 right-1.5 size-2 rounded-full bg-accent-emphasis ring-2",
          ringClass,
        )}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-emphasis px-1 text-xs leading-none font-semibold text-white tabular-nums ring-2",
        ringClass,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

type Badge = {
  count: number;
  setCount: Dispatch<SetStateAction<number>>;
};

const BadgeContext = createContext<Badge | null>(null);

/**
 * Holds the bell's count for as long as the shell stays on screen. It starts
 * from what the page loaded with; the notifications page changes it as
 * notifications arrive and are read, so the bell never waits for a timer.
 */
export function BellProvider({
  initial,
  children,
}: {
  /** The count the page loaded with. */
  initial: number;
  children: ReactNode;
}) {
  const [count, setCount] = useState(initial);
  const [loadedWith, setLoadedWith] = useState(initial);
  // A page that loads with a different count (the shell was rebuilt) wins.
  if (loadedWith !== initial) {
    setLoadedWith(initial);
    setCount(initial);
  }
  return <BadgeContext value={{ count, setCount }}>{children}</BadgeContext>;
}

/** The bell's count and a way to change it. */
export function useBellCount(): Badge {
  const badge = use(BadgeContext);
  if (!badge)
    throw new Error("useBellCount is only for pages inside the shell.");
  return badge;
}
