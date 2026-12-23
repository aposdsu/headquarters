"use client";

import { useEffect, useState } from "react";

/**
 * Pages keep room at their end for an action bar one line tall, its minimum
 * height. When its labels wrap, this adds the rest of the bar's height, so the
 * page's last field can still scroll clear.
 */
export function BottomBarRoom() {
  const [height, setHeight] = useState(0);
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
      setHeight(Math.max(0, ...extra));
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
    };
  }, []);
  // An element, since the page doesn't scroll to the end of <body>'s margin.
  return (
    height > 0 && <div aria-hidden className="shrink-0" style={{ height }} />
  );
}
