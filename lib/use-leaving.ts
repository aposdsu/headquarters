"use client";

import { useEffect, useRef } from "react";

/**
 * Calls `onLeave` when a link to another page is followed in this tab, by
 * mouse or keyboard, before the next page has loaded. A page that changes its
 * own address after a pause drops that change here: the router keeps only the
 * latest move, so it would call off the page that's opening. A form with
 * unsaved words stops the click (`preventDefault`) and asks first.
 */
export function useLeaving(
  onLeave: (link: HTMLAnchorElement, click: MouseEvent) => void,
) {
  const latest = useRef(onLeave);
  useEffect(() => {
    latest.current = onLeave;
  });
  useEffect(() => {
    function clicked(e: MouseEvent) {
      // Stopped already, such as by another form on the page that asks.
      if (e.defaultPrevented) return;
      // These open the link in another tab or window, or save it.
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const link =
        e.target instanceof Element &&
        e.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.hasAttribute("download")) return;
      // These open a menu or a window over the page; the address is for
      // when JavaScript is off.
      if (link.hasAttribute("aria-haspopup")) return;
      if (link.target && link.target !== "_self") return;
      // An email or phone link opens an app, and the page stays.
      if (!link.protocol.startsWith("http")) return;
      if (
        link.origin === window.location.origin &&
        link.pathname === window.location.pathname
      )
        return;
      latest.current(link, e);
    }
    // On the document, so it covers the menu's links as well as the page's own.
    document.addEventListener("click", clicked, true);
    return () => document.removeEventListener("click", clicked, true);
  }, []);
}
