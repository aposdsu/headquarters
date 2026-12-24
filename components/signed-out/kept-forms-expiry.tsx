"use client";

import { useEffect } from "react";
import { dropExpired } from "@/lib/kept-forms";
import { dropExpiredTyped, limitAnyTyped } from "@/lib/messages/drafts";

/**
 * Deletes what was kept while signing in again once it's half an hour old,
 * whichever page the tab was left on, the sign-in screens included. There,
 * `signedOut` starts the half hour for messages typed before a session ended
 * with nothing open to notice.
 */
export function KeptFormsExpiry({ signedOut = false }) {
  useEffect(() => {
    if (signedOut) limitAnyTyped(sessionStorage);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      const left = [
        dropExpired(sessionStorage),
        dropExpiredTyped(sessionStorage),
      ].filter((ms) => ms !== null);
      if (left.length > 0) timer = setTimeout(check, Math.min(...left));
    };
    check();
    // A sleeping computer or a background tab holds timers back.
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", check);
    };
  }, [signedOut]);
  return null;
}
