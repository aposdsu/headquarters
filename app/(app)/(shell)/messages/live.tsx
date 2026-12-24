"use client";

import { useCallback } from "react";
import { liveService } from "./live-service";
import { MessagesPage } from "./messages";

/** The page on the live service. */
export function LiveMessages({
  me,
  managesChats,
  timeZone,
}: {
  me: string;
  /** Whether they hold "Manage chapter chats". */
  managesChats: boolean;
  timeZone: string;
}) {
  const load = useCallback(
    async () => liveService(me, managesChats),
    [me, managesChats],
  );
  return <MessagesPage load={load} timeZone={timeZone} />;
}
