"use client";

import { useEffect } from "react";

/**
 * Pages keep room at their end for an action bar one line tall, its minimum
 * height. When its labels wrap, the page gets the rest of the bar's height, so
 * its last field can still scroll clear.
 */
export function BottomBarRoom() {
  useEffect(() => {
    const measure = () => {
      const extra = [...document.querySelectorAll("[data-bottom-bar]")].map(
        (bar) => {
          const style = getComputedStyle(bar);
          const oneLine = parseFloat(style.minHeight);
          // The tab bar has no minimum: its room is the page's own padding.
          if (style.position !== "fixed" || !oneLine) return 0;
          const safeArea =
            parseFloat(style.paddingBottom) - parseFloat(style.paddingTop);
          return bar.getBoundingClientRect().height - safeArea - oneLine;
        },
      );
      const most = Math.max(0, ...extra);
      document.body.style.marginBottom = most ? `${most}px` : "";
    };
    // A bar changes height without the page's elements changing when the text
    // size does.
    const sizes = new ResizeObserver(measure);
    const watch = () => {
      sizes.disconnect();
      for (const bar of document.querySelectorAll("[data-bottom-bar]"))
        sizes.observe(bar);
      measure();
    };
    watch();
    const changes = new MutationObserver(watch);
    changes.observe(document.body, { childList: true, subtree: true });
    return () => {
      sizes.disconnect();
      changes.disconnect();
      document.body.style.marginBottom = "";
    };
  }, []);
  return null;
}
