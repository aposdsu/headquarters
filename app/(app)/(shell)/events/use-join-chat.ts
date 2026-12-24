"use client";

import { useState } from "react";
import { toast } from "sonner";
import { within15s } from "@/lib/utils";
import { joinChat } from "./chat-actions";

// Placeholder copy, not yet worded by the designer.
const REFUSED = "You can't join this event's chat right now.";
const UNANSWERED =
  "Couldn't join the chat. Check your connection and try again.";

/** Joins an event's chat, and says so when it doesn't work. Joining twice is safe. */
export function useJoinChat(eventId: string, joined: () => void) {
  const [busy, setBusy] = useState(false);
  async function join() {
    if (busy) return;
    setBusy(true);
    const answer = await within15s(joinChat({ eventId })).catch(() => null);
    setBusy(false);
    if (answer?.ok) return joined();
    toast.error(
      !answer
        ? UNANSWERED
        : (answer.error === "invalid-input" &&
            answer.fieldErrors["chat-full"]?.[0]) ||
            REFUSED,
    );
  }
  return { busy, join: () => void join() };
}
