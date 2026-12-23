"use client";

import { MessagesPage } from "./messages";
import { loadMadeUp } from "./stand-in-service";

/** The page on the stand-in service, for a copy of HQ with no live one. */
export function MadeUpMessages({ timeZone }: { timeZone: string }) {
  return <MessagesPage load={loadMadeUp} timeZone={timeZone} />;
}
