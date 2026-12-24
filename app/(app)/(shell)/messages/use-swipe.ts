"use client";

import { useEffect, useRef, type RefObject } from "react";
import { hasTwoPanes } from "../../_shell/side-column-room";

// A chat's row under a finger: held, it opens its choices, and on a phone it
// goes sideways, showing what's behind it. Swiped most of the way, the first
// choice of that side happens as the finger lets go.

const HOLD_MS = 450;
/** What a finger moves before it's a swipe or a scroll. */
const STILL = 10;
/** How wide each choice behind the row is. */
const EACH = 76;
/** Let go past this, the row stays open. */
const STAYS_OPEN = 60;
/** This much of the row's width. */
const FAR = 0.55;
const SLIDE_MS = 180;
/** The list holds still for a moment after a touch, so the row stays away until then. */
const GONE_MS = 900;
/** The click that ends a swipe comes within this. */
const CLICK_MS = 350;

export type Side = "left" | "right";
export type Behind = {
  /** How many choices this side has. */
  count: number;
  /** What happens at once when it's swiped most of the way. */
  atOnce?: () => void;
};

/** The row that was left open, which closes when another is touched. */
const leftOpen: { close: (() => void) | null } = { close: null };

/** `row` holds, in this order, what's behind on the left, on the right, and what's in front. */
export function useSwipe(
  row: RefObject<HTMLElement | null>,
  given: { behind: Record<Side, Behind>; onHold: () => void },
) {
  const latest = useRef(given);
  useEffect(() => {
    latest.current = given;
  });
  useEffect(() => {
    const el = row.current!;
    const [right, left, front] = [...el.children] as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    let holding: ReturnType<typeof setTimeout> | undefined;
    let finishing: ReturnType<typeof setTimeout>[] = [];
    let from: { id: number; x: number; y: number; at: number } | null = null;
    let moving = false;
    let far = false;
    let at = 0;
    let quietUntil = 0;

    const behind = () => latest.current.behind[at > 0 ? "right" : "left"];
    function moveTo(x: number, all = false) {
      at = x;
      front.style.transform = x ? `translateX(${x}px)` : "";
      for (const [side, shown] of [
        [right, x],
        [left, -x],
      ] as const) {
        side.style.visibility = shown > 0 ? "visible" : "hidden";
        side.style.width = `${Math.max(shown > 0 ? behind().count * EACH : 0, shown)}px`;
        side.toggleAttribute("data-far", all);
      }
      if (x === 0 && leftOpen.close === close) leftOpen.close = null;
    }
    const close = () => moveTo(0);

    const down = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      if (leftOpen.close !== close) leftOpen.close?.();
      if (!front.contains(e.target as Node)) return;
      finishing.forEach(clearTimeout);
      from = { id: e.pointerId, x: e.clientX, y: e.clientY, at };
      moving = far = false;
      clearTimeout(holding);
      holding = setTimeout(() => {
        from = null;
        quietUntil = Infinity;
        close();
        latest.current.onHold();
      }, HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return;
      const [across, along] = [e.clientX - from.x, e.clientY - from.y];
      const { right: r, left: l } = latest.current.behind;
      if (!moving) {
        if (Math.hypot(across, along) < STILL) return;
        clearTimeout(holding);
        const sideways = Math.abs(across) > Math.abs(along) * 1.2;
        if (!sideways || hasTwoPanes()) return void (from = null);
        moving = true;
        front.style.transition = "none";
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // The finger has just gone, which "pointercancel" says too.
        }
      }
      const width = el.clientWidth;
      at = Math.min(
        r.count ? width : 0,
        Math.max(l.count ? -width : 0, from.at + across),
      );
      const now = Math.abs(at) > width * FAR && Boolean(behind().atOnce);
      // A short buzz where letting go does something.
      if (now && !far) navigator.vibrate?.(8);
      far = now;
      moveTo(at, far);
    };
    const end = (e: PointerEvent) => {
      clearTimeout(holding);
      if (quietUntil === Infinity) quietUntil = performance.now() + CLICK_MS;
      if (!from || e.pointerId !== from.id) return;
      from = null;
      if (!moving) return;
      quietUntil = performance.now() + CLICK_MS;
      front.style.removeProperty("transition");
      const lifted = e.type === "pointerup";
      const does = lifted && far ? behind().atOnce : undefined;
      if (does) {
        const goes = at < 0;
        moveTo(goes ? -el.clientWidth : el.clientWidth, true);
        const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
        // Done even if the row leaves the list meanwhile.
        setTimeout(does, still ? 0 : SLIDE_MS);
        finishing = [setTimeout(close, SLIDE_MS + (goes ? GONE_MS : 0))];
      } else if (lifted && Math.abs(at) > STAYS_OPEN) {
        moveTo(Math.sign(at) * behind().count * EACH);
        leftOpen.close = close;
      } else close();
    };
    const click = (e: MouseEvent) => {
      if (performance.now() < quietUntil) {
        quietUntil = 0;
        e.preventDefault();
        e.stopPropagation();
      } else if (at !== 0) {
        // Tapping an open row closes it, and what's behind it has been chosen.
        if (front.contains(e.target as Node)) {
          e.preventDefault();
          e.stopPropagation();
        }
        close();
      }
    };
    // A finger held on a link would bring up the phone's own menu.
    const menu = (e: MouseEvent) => {
      if ((e as PointerEvent).pointerType === "touch") e.preventDefault();
    };

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("click", click, true);
    el.addEventListener("contextmenu", menu);
    return () => {
      clearTimeout(holding);
      finishing.forEach(clearTimeout);
      if (leftOpen.close === close) leftOpen.close = null;
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      el.removeEventListener("click", click, true);
      el.removeEventListener("contextmenu", menu);
    };
  }, [row]);
}
