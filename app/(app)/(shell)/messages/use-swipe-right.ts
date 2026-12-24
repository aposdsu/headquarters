"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { hasTwoPanes } from "../../_shell/side-column-room";
import { HOLD_MS } from "./message-options";
import { EDGE } from "./use-drag";

// A finger taking one message to the right, such as to reply to it. It comes
// back by itself when the finger lets go.

/** What a finger moves before it's a swipe or a scroll. */
const STILL = 10;
/** Let go past this, it's done. */
const FAR = 56;
/** From here on the message follows only slowly. */
const FREE = 64;
const BACK_MS = 260;

/**
 * Sets, on the row, `--swiped` (how far it has gone), `--swiped-part` (0 to 1,
 * how near it is to being done) and `data-swiped-far` once letting go does it.
 * Answers whether it's being swiped now.
 */
export function useSwipeRight(
  row: RefObject<HTMLElement | null>,
  /** Null when swiping does nothing. */
  onSwiped: (() => void) | null,
): boolean {
  const [swiping, setSwiping] = useState(false);
  const latest = useRef(onSwiped);
  useEffect(() => {
    latest.current = onSwiped;
  });
  const enabled = onSwiped !== null;
  useEffect(() => {
    const el = row.current;
    if (!el || !enabled) return;
    let from: { id: number; x: number; y: number; at: number } | null = null;
    let moving = false;
    let far = false;
    let settling: ReturnType<typeof setTimeout> | undefined;

    function reset() {
      clearTimeout(settling);
      el!.style.removeProperty("transform");
      el!.style.removeProperty("transition");
      el!.style.removeProperty("--swiped");
      el!.style.removeProperty("--swiped-part");
      el!.removeAttribute("data-swiped-far");
      setSwiping(false);
    }
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      // From a phone's left edge, a swipe goes back to the list.
      if (!hasTwoPanes() && e.clientX < EDGE) return;
      from = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp };
      moving = far = false;
    };
    const move = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return;
      const across = e.clientX - from.x;
      if (!moving) {
        const along = Math.abs(e.clientY - from.y);
        if (Math.hypot(across, along) < STILL) return;
        // Held first, it has opened the message's options.
        const held = e.timeStamp - from.at >= HOLD_MS;
        if (held || across < along * 1.5) return void (from = null);
        moving = true;
        reset();
        el.style.transition = "none";
        setSwiping(true);
      }
      const gone = Math.max(0, across);
      const now = gone >= FAR;
      // A short buzz where letting go does something.
      if (now && !far) navigator.vibrate?.(8);
      far = now;
      const x = gone < FREE ? gone : FREE + (gone - FREE) / 4;
      el.style.transform = `translateX(${x}px)`;
      el.style.setProperty("--swiped", `${x}px`);
      el.style.setProperty("--swiped-part", `${Math.min(1, gone / FAR)}`);
      el.toggleAttribute("data-swiped-far", far);
    };
    const end = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return;
      from = null;
      if (!moving) return;
      moving = false;
      const does = far && e.type === "pointerup";
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.style.transition = still ? "none" : `transform ${BACK_MS}ms ease-out`;
      el.style.transform = "translateX(0)";
      el.style.setProperty("--swiped-part", "0");
      settling = setTimeout(reset, still ? 0 : BACK_MS);
      if (does) latest.current?.();
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    return () => {
      if (moving || settling) reset();
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
    };
  }, [row, enabled]);
  return swiping;
}
