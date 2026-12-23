"use client";

import { useEffect, useSyncExternalStore } from "react";
import { DESKTOP } from "@/lib/use-media";

/** The least width a page's main column, or a column of Home, may have. */
const LEAST = 15;
const NO_HOME_COLUMNS = "data-no-home-columns";
const NO_SEARCH_FILTERS = "data-no-search-filters";
const MARKS = [
  "data-no-side-column",
  "data-no-side-photo",
  "data-no-settings-menu",
  NO_HOME_COLUMNS,
  NO_SEARCH_FILTERS,
  "data-no-form-columns",
  // Not about room: text at least a quarter larger than usual.
  "data-large-text",
];

/**
 * Says on <html> which pages have too little room for their columns, leaving
 * the main one under 15rem: tablet pages with a side column, Settings beside
 * its menu, and Home, and desktop's Search and event form. For the
 * `tablet-side`, `tablet-photo`, `settings-menu` and `form-columns` variants in
 * globals.css, and the hooks below. Measured here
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
        // Search's filters are as wide as the least its results may have.
        beside < LEAST * rem,
        // Both of the event form's columns hold fields: 320px on the right.
        Math.min(320, width - 320 - 2 * rem) < LEAST * rem,
        rem >= 20,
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

/** Whether <html> is without this mark. */
function useWithout(mark: string): boolean {
  return useSyncExternalStore(
    (change) => {
      const observer = new MutationObserver(change);
      observer.observe(document.documentElement, { attributeFilter: [mark] });
      return () => observer.disconnect();
    },
    () => !document.documentElement.hasAttribute(mark),
    () => true,
  );
}

/** Whether Home's two columns each have 15rem, on a screen wide enough for them. */
export const useHomeColumns = () => useWithout(NO_HOME_COLUMNS);

/** Whether Search's results have 15rem beside the filters' column, on desktop. */
export const useSearchFilters = () => useWithout(NO_SEARCH_FILTERS);
