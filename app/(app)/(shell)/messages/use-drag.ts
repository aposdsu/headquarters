"use client";

import { useEffect, useRef, type RefObject } from "react";

// A finger going sideways over a chat: from the left edge it takes the chat
// away, and from anywhere else, to the left, it shows every message's time.

/** This close to the left edge, a swipe goes back. */
const EDGE = 26;
/** The room the times need. */
const TIMES = 76;

export function useDrag(
  pane: RefObject<HTMLElement | null>,
  {
    enabled,
    onBack,
    onTimes,
  }: {
    enabled: boolean;
    onBack: () => void;
    onTimes: (shown: boolean) => void;
  },
) {
  const latest = useRef({ onBack, onTimes });
  useEffect(() => {
    latest.current = { onBack, onTimes };
  });
  useEffect(() => {
    const el = pane.current;
    if (!el || !enabled) return;
    let from: { id: number; x: number; y: number; at: number } | null = null;
    let doing: "back" | "times" | null = null;

    const down = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      from = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp };
      doing = null;
    };
    const move = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return;
      const across = e.clientX - from.x;
      if (!doing) {
        const down = Math.abs(e.clientY - from.y);
        if (Math.hypot(across, down) < 10) return;
        if (Math.abs(across) < down * 1.5) return void (from = null);
        if (across > 0 && from.x - el.getBoundingClientRect().left < EDGE) {
          doing = "back";
          el.style.transition = "none";
        } else if (across < 0) {
          doing = "times";
          latest.current.onTimes(true);
        } else return void (from = null);
      }
      if (doing === "back")
        el.style.transform = `translateX(${Math.max(0, across)}px)`;
      else
        el.style.setProperty(
          "--aside",
          `${Math.min(TIMES, Math.max(0, -across))}px`,
        );
    };
    const end = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return;
      const across = e.clientX - from.x;
      const speed = across / Math.max(1, e.timeStamp - from.at);
      if (doing === "times") {
        el.style.removeProperty("--aside");
        latest.current.onTimes(false);
      }
      if (doing === "back") {
        el.style.removeProperty("transition");
        const goes =
          e.type === "pointerup" &&
          (across > el.clientWidth * 0.35 || (across > 25 && speed > 0.4));
        if (goes) {
          // Stays off to the side until the page has taken it away.
          el.style.transform = "translateX(100%)";
          setTimeout(() => el.style.removeProperty("transform"), 400);
          latest.current.onBack();
        } else el.style.removeProperty("transform");
      }
      from = null;
      doing = null;
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
    };
  }, [pane, enabled]);
}
