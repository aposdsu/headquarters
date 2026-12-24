"use client";

import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { RowChoice } from "./part";
import { useSwipe, type Behind, type Side } from "./use-swipe";

type Swipe = RowChoice & { swipe: NonNullable<RowChoice["swipe"]> };

/**
 * A chat's row, with some of its choices behind it for a finger on a phone. All
 * of them are in the row's menu, so nothing else needs what's behind it.
 */
export function SwipeRow({
  actions,
  onHold,
  children,
}: {
  actions: readonly RowChoice[];
  onHold: () => void;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const on = (side: Side) =>
    actions.filter((one): one is Swipe => one.swipe?.to === side);
  const behind = (side: Side): Behind => ({
    count: on(side).length,
    atOnce: on(side).find((one) => one.swipe.atOnce)?.choose,
  });
  useSwipe(row, {
    behind: { right: behind("right"), left: behind("left") },
    onHold,
  });
  return (
    <div
      ref={row}
      className="relative touch-pan-y overflow-hidden pointer-coarse:select-none"
    >
      {(["right", "left"] as const).map((side) => (
        <div
          key={side}
          aria-hidden
          className={cn(
            "group/side invisible absolute inset-y-0 flex",
            side === "right" ? "left-0" : "right-0",
          )}
        >
          {on(side).map(({ swipe, icon: Icon, choose }) => (
            <button
              key={swipe.to + String(swipe.atOnce)}
              type="button"
              tabIndex={-1}
              onClick={choose}
              className={cn(
                "flex min-w-0 flex-col items-center justify-center gap-1 overflow-hidden text-xs font-semibold text-white",
                swipe.atOnce
                  ? "flex-1"
                  : "w-19 shrink-0 group-data-far/side:w-0",
                swipe.atOnce && side === "right"
                  ? "bg-accent-emphasis"
                  : "bg-fg-muted dark:bg-border-field",
              )}
            >
              <Icon aria-hidden className="size-5" />
              {swipe.label}
            </button>
          ))}
        </div>
      ))}
      <div className="relative bg-canvas transition-transform duration-200 [-webkit-touch-callout:none] motion-reduce:transition-none">
        {children}
      </div>
    </div>
  );
}
