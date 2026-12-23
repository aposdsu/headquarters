"use client";

import { useState } from "react";
import { useMessages } from "./context";

/** Starts a chat with these people, or opens the one they have. */
export function useStartChat() {
  const { service, nav } = useMessages();
  /** Who one is being started with. */
  const [starting, setStarting] = useState<readonly string[] | null>(null);

  /** Answers why it couldn't, or null once it's open. */
  async function start(
    memberIds: string[],
    name?: string,
  ): Promise<string | null> {
    if (starting) return null;
    setStarting(memberIds);
    const started = await service?.startChat(memberIds, name).catch(() => null);
    setStarting(null);
    if (!started?.ok)
      return started?.words ?? "Couldn't start the chat. Try again.";
    nav.go({ chatId: started.chatId, about: false });
    return null;
  }
  return { start, starting };
}
