"use client";

import { useCallback } from "react";
import { liveService } from "./live-service";
import { MessagesPage } from "./messages";

/** The page on the live service. */
export function LiveMessages({
  me,
  timeZone,
}: {
  me: string;
  timeZone: string;
}) {
  const load = useCallback(async () => liveService(me), [me]);
  return <MessagesPage load={load} timeZone={timeZone} />;
}
