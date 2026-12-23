"use client";

import { MessagesPage } from "./messages";
import { loadMadeUp } from "./stand-in-service";

/** The page on the stand-in service, until there's a live one to connect to. */
export function MadeUpMessages({ timeZone }: { timeZone: string }) {
  return <MessagesPage load={loadMadeUp} timeZone={timeZone} />;
}
