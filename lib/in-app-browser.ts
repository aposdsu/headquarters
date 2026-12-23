"use client";

import { useSyncExternalStore } from "react";

// Chat and social apps can open a link in a window of their own, where Google
// may refuse to sign anyone in, on a page that never comes back. Only what an
// app says about itself counts: a wrong hint in a real browser would be worse
// than none.

/** The apps that name themselves, then Android's window inside any app. */
const INSIDE_AN_APP =
  /\b(FBAN|FBAV|FB_IAB|Instagram|Snapchat|TikTok|musical_ly|BytedanceWebview|Line\/|MicroMessenger|KAKAOTALK|LinkedInApp|Pinterest\/|Twitter for)|; wv\)/;

export const saysInsideAnApp = (userAgent: string) =>
  INSIDE_AN_APP.test(userAgent);

/**
 * Whether HQ is open inside another app, as far as can be told. Never for HQ
 * opened from the Home Screen, which can look the same on an iPhone.
 */
export function insideAnotherApp(
  page: Pick<Window, "matchMedia" | "navigator"> = window,
): boolean {
  const installed =
    page.matchMedia("(display-mode: standalone)").matches ||
    // Safari's own word for it, from before the display mode.
    (page.navigator as Navigator & { standalone?: boolean }).standalone ===
      true;
  return !installed && saysInsideAnApp(page.navigator.userAgent);
}

const never = () => () => {};

/** `insideAnotherApp`, and false until the page runs in the browser. */
export const useInsideAnotherApp = () =>
  useSyncExternalStore(
    never,
    () => insideAnotherApp(),
    () => false,
  );
