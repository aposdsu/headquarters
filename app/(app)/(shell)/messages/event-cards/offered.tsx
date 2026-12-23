"use client";

import { useEffect } from "react";

// Whether this member can share events. A part's lists have no other way to know
// that Events is switched off for them.
let offered = true;
export const eventsOffered = () => offered;
export const offerEvents = (on: boolean) => void (offered = on);

/** Says whether Events is on for the member, for as long as Messages shows. */
export function EventsOffered({ on }: { on: boolean }) {
  useEffect(() => {
    offerEvents(on);
    return () => offerEvents(true);
  }, [on]);
  return null;
}
