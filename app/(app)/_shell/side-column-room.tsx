"use client";

import { useEffect, useSyncExternalStore } from "react";
import { DESKTOP } from "@/lib/use-media";

/** The least width a page's main column, or a column of Home, may have. */
const LEAST = 15;
const NO_HOME_COLUMNS = "data-no-home-columns";
const MARKS = [
  "data-no-side-column",
  "data-no-side-photo",
  "data-no-settings-menu",
  NO_HOME_COLUMNS,
];

/**
 * Says on <html> which pages have too little room for their columns, leaving
 * the main one under 15rem: tablet pages with a side column, Settings beside
 * its menu, and Home. For the `tablet-side`, `tablet-photo` and
 * `settings-menu` variants in globals.css, and `useHomeColumns`. Measured here
 * because a media query doesn't see text enlarged on the page alone, and a
 * container query would hold the action bar that sticks to the window in some
 * browsers.
 */
export function SideColumnRoom() {
  useEffect(() => {
    const main = document.querySelector("main")!;
    const root = document.documentElement;
    const measure = () => {
      const page = getComputedStyle(main);
      const width =
        main.clientWidth -
        parseFloat(page.paddingLeft) -
        parseFloat(page.paddingRight);
      const rem = parseFloat(getComputedStyle(root).fontSize);
      const desktop = window.matchMedia(DESKTOP).matches;
      const beside = width - (1.5 + LEAST) * rem;
      const menu = (desktop ? 13.75 : 12.5) * rem;
      const homeColumn = (width - (desktop ? 1.5 : 1) * rem) / 2;
      const short = [
        beside < 256,
        beside < 296,
        beside < menu,
        homeColumn < LEAST * rem,
      ];
      MARKS.forEach((mark, i) => root.toggleAttribute(mark, short[i]));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    return () => {
      observer.disconnect();
      MARKS.forEach((mark) => root.removeAttribute(mark));
    };
  }, []);
  return null;
}

/** Whether Home's two columns each have 15rem, on a screen wide enough for them. */
export function useHomeColumns(): boolean {
  return useSyncExternalStore(
    (change) => {
      const observer = new MutationObserver(change);
      observer.observe(document.documentElement, {
        attributeFilter: [NO_HOME_COLUMNS],
      });
      return () => observer.disconnect();
    },
    () => !document.documentElement.hasAttribute(NO_HOME_COLUMNS),
    () => true,
  );
}
