"use client";

import { MessageCircle } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import type { EventChat } from "@/lib/messages/shared-event";
import { useJoinChat } from "../use-join-chat";

// The event's chat, for whoever is in it or may join it.
// Its place among the page's other actions is a placeholder: the designer
// hasn't said where on the page it goes.
export function ChatButton({ id, chat }: { id: string; chat: EventChat }) {
  // Said at once, until the page's own answer comes. Leaving it elsewhere brings
  // a new page, so this never outlasts being in it.
  const [joined, setJoined] = useState(false);
  const { busy, join } = useJoinChat(id, () => setJoined(true));
  if (chat.isIn || joined)
    return (
      <Link
        href={`/messages/${chat.id}`}
        className={buttonClass("default", undefined, "lg:w-full")}
      >
        <MessageCircle aria-hidden />
        Open chat
      </Link>
    );
  return (
    <Button busy={busy} className="lg:w-full" onClick={join}>
      <MessageCircle aria-hidden />
      {/* Placeholder copy while it's joining, not yet worded by the designer. */}
      {busy ? "Joining…" : "Join chat"}
    </Button>
  );
}
