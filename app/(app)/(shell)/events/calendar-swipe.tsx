"use client";

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  gestureOf,
  settleMs,
  speedAt,
  stepFor,
  type Sample,
} from "@/lib/swipe";
import { cn } from "@/lib/utils";

// Swiping the phone's calendar. The day, week or month follows the finger with
// the ones on either side beside it, and letting go moves on or springs back.

/** What's under the finger, and so how far one swipe goes. */
export type Swiped = "day" | "week" | "month";
export type Step = -1 | 1;

/** A touch this near the side of the screen is the phone's own Back gesture. */
const EDGE = 24;
/** Starts at four times its average speed, then slows to a stop. */
const SETTLE = "cubic-bezier(0.25, 1, 0.5, 1)";

type Drag = {
  what: Swiped;
  finger: number;
  x: number;
  y: number;
  /** Not yet known to be a swipe, one, or on its way to where it ends. */
  is: "touch" | "swipe" | "settling";
  /** Where it was as this finger came down: not 0 when it was caught moving. */
  from: number;
  /** How far it is now, below 0 toward the next. */
  offset: number;
  size: number;
  samples: Sample[];
  /** What scrolls sideways under the finger before it can swipe. */
  box: Element | null;
  stop: () => void;
};

/**
 * Follows a finger over the element that has `area`. In it, what can be swiped
 * says so with `data-swipe`, and each `Rail` moves. `swiping` is what's being
 * swiped, so the ones beside it are drawn only then.
 *
 * Which way a touch goes is decided here and not with `touch-action`, which
 * can't tell a day that still has room to scroll from one that doesn't.
 */
export function useSwipe({
  on,
  onStep,
  onSwiped,
}: {
  on: boolean;
  onStep: (what: Swiped, step: Step) => void;
  /** After any swipe, one that sprang back too. */
  onSwiped: () => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [swiping, setSwiping] = useState<Swiped | null>(null);
  const settled = useEffectEvent((what: Swiped, step: Step | 0) => {
    // Together, so the new day takes its place in the same frame as the one
    // that slid in goes.
    flushSync(() => {
      setSwiping(null);
      if (step) onStep(what, step);
    });
    onSwiped();
  });

  useEffect(() => {
    const el = area.current;
    if (!el || !on) return;
    let drag: Drag | null = null;

    const rails = () => [...el.querySelectorAll<HTMLElement>("[data-rail]")];
    /** Where a rail goes for an offset. Some move only one way. */
    const place = (rail: HTMLElement, { offset, size, what }: Drag) => {
      const step = offset < 0 ? "1" : "-1";
      const moves = rail.dataset.rail!.split(" ").includes(step);
      const by = `${moves ? ((offset / size) * 100).toFixed(4) : 0}%`;
      return what === "month"
        ? `translate3d(0, ${by}, 0)`
        : `translate3d(${by}, 0, 0)`;
    };
    const follow = (d: Drag, offset: number) => {
      d.offset = offset;
      for (const rail of rails()) rail.style.transform = place(rail, d);
    };
    const finish = (d: Drag, step: Step | 0) => {
      drag = null;
      settled(d.what, step);
      for (const rail of rails()) rail.style.transform = "";
    };
    const settle = (d: Drag, step: Step | 0, speed: number) => {
      const rest = step ? d.size - Math.abs(d.offset) : Math.abs(d.offset);
      if (
        rest < 1 ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      )
        return finish(d, step);
      const before = rails().map((rail) => [rail, rail.style.transform]);
      follow(d, -step * d.size);
      d.is = "settling";
      const moves = (before as [HTMLElement, string][]).map(
        ([rail, transform]) =>
          rail.animate([{ transform }, { transform: rail.style.transform }], {
            duration: settleMs(rest, speed, step !== 0),
            easing: SETTLE,
          }),
      );
      d.stop = () => moves.forEach((m) => m.cancel());
      moves[0]!.onfinish = () => finish(d, step);
    };

    const fingerOf = (e: TouchEvent) =>
      [...e.changedTouches].find((t) => t.identifier === drag?.finger);

    // A touch belongs to what it began on, even once that's been replaced. Its
    // events don't reach the calendar then, so they're heard there.
    let unlisten = () => {};
    const listenTo = (target: Element) => {
      unlisten();
      const hear = (e: Event) => {
        if (el.contains(target)) return;
        if (e.type === "touchmove") move(e as TouchEvent);
        else end(e as TouchEvent);
      };
      const types = ["touchmove", "touchend", "touchcancel"];
      for (const type of types)
        target.addEventListener(type, hear, { passive: false });
      unlisten = () => {
        for (const type of types) target.removeEventListener(type, hear);
      };
    };

    const start = (e: TouchEvent) => {
      const target = e.target as Element;
      const touch = e.changedTouches[0]!;
      const { identifier: finger, clientX: x, clientY: y } = touch;
      const fingers = [...e.touches].map((t) => t.identifier);
      if (
        drag?.is === "settling" ||
        (drag?.is === "swipe" && !fingers.includes(drag.finger))
      ) {
        // Caught where it is, to keep dragging either way. So is a swipe whose
        // finger left without a word.
        const main = rails().find((r) => r.dataset.rail === "-1 1")!;
        const at = new DOMMatrixReadOnly(getComputedStyle(main).transform);
        const from = drag.what === "month" ? at.m42 : at.m41;
        drag.stop();
        follow(drag, from);
        const samples = [{ at: e.timeStamp, offset: from }];
        drag = { ...drag, is: "swipe", finger, x, y, from, samples };
        listenTo(target);
        return;
      }
      if (drag?.is === "swipe") return;
      drag = null;
      // Two fingers are a pinch.
      if (e.touches.length > 1) return;
      const what = target.closest<HTMLElement>("[data-swipe]")?.dataset
        .swipe as Swiped | undefined;
      if (!what || x < EDGE || x > window.innerWidth - EDGE) return;
      drag = {
        what,
        finger,
        x,
        y,
        is: "touch",
        from: 0,
        offset: 0,
        size: 0,
        samples: [],
        box: target.closest("[data-scrolls-first]"),
        stop: () => {},
      };
      listenTo(target);
    };

    const move = (e: TouchEvent) => {
      const touch = fingerOf(e);
      if (!drag || !touch || drag.is === "settling") return;
      const upDown = drag.what === "month";
      const [dx, dy] = [touch.clientX - drag.x, touch.clientY - drag.y];
      const [along, across] = upDown ? [dy, dx] : [dx, dy];
      if (drag.is === "touch") {
        const is = gestureOf(along, across);
        if (is === "tap") return;
        // Decided once, for the rest of the touch. A scroll is the browser's.
        if (is === "scroll" || !e.cancelable || scrollsFirst(drag.box, along)) {
          drag = null;
          return;
        }
        const { what } = drag;
        flushSync(() => setSwiping(what));
        const rail = rails()[0]!;
        drag.is = "swipe";
        drag.size = upDown ? rail.offsetHeight : rail.offsetWidth;
      }
      e.preventDefault();
      const { size, from, samples } = drag;
      // One step at most.
      follow(drag, Math.max(-size, Math.min(size, from + along)));
      samples.push({ at: e.timeStamp, offset: drag.offset });
    };

    const end = (e: TouchEvent) => {
      if (!drag || !fingerOf(e)) return;
      if (drag.is !== "swipe") {
        if (drag.is === "touch") drag = null;
        return;
      }
      // So the touch that ends a swipe opens nothing.
      if (e.cancelable) e.preventDefault();
      const speed = speedAt(drag.samples, e.timeStamp);
      const step =
        e.type === "touchcancel" ? 0 : stepFor(drag.offset, drag.size, speed);
      settle(drag, step, speed);
    };

    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end, { passive: false });
    el.addEventListener("touchcancel", end);
    return () => {
      drag?.stop();
      unlisten();
      // A phone turned mid-swipe can become a wider screen, with no swipe to
      // finish this one.
      if (drag) setSwiping(null);
      drag = null;
      for (const rail of rails()) rail.style.transform = "";
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [on]);

  return { area, swiping };
}

/** A day too crowded for the screen scrolls sideways until it's at that end. */
function scrollsFirst(box: Element | null, along: number) {
  if (!box) return false;
  const left = box.scrollWidth - box.clientWidth - box.scrollLeft;
  return along < 0 ? left > 1 : box.scrollLeft > 0;
}

/**
 * What a swipe moves: `children`, with the one before and the one after beside
 * it (above and below it for a month) while it's being swiped.
 */
export function Rail({
  steps,
  upDown = false,
  className,
  beside,
  children,
}: {
  /** The ways it can move now; none while nothing is swiped. */
  steps: Step[];
  upDown?: boolean;
  className?: string;
  beside: (step: Step) => ReactNode;
  children: ReactNode;
}) {
  const moving = steps.length > 0;
  return (
    <div className={cn(className, moving && "overflow-clip")}>
      <div
        data-rail={steps.join(" ")}
        className={cn("relative", className, moving && "will-change-transform")}
      >
        {children}
        {steps.map((step) => (
          <div
            key={step}
            inert
            aria-hidden
            className={cn("absolute top-0 left-0 size-full", className)}
            style={{ [upDown ? "top" : "left"]: `${step * 100}%` }}
          >
            {beside(step)}
          </div>
        ))}
      </div>
    </div>
  );
}
