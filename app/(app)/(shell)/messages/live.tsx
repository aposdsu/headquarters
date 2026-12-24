"use client";

import { useCallback, useState } from "react";
import type { PushSetup } from "@/server/notifications/push-setup";
import { liveService } from "./live-service";
import { MessagesPage } from "./messages";

/** The page on the live service. */
export function LiveMessages({
  me,
  managesChats,
  pushSetup,
  timeZone,
}: {
  me: string;
  /** Whether they hold "Manage chapter chats". */
  managesChats: boolean;
  /** Until they've been asked whether to turn push on. */
  pushSetup: PushSetup | null;
  timeZone: string;
}) {
  // The page is made again with none once they've been asked, which mustn't
  // start Messages over.
  const [firstSetup] = useState(pushSetup);
  const load = useCallback(
    async () => liveService(me, managesChats, firstSetup),
    [me, managesChats, firstSetup],
  );
  return <MessagesPage load={load} timeZone={timeZone} />;
}
