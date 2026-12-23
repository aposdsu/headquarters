"use client";

import { Ban } from "lucide-react";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages } from "../context";
import { row } from "../people/list";
import { firstName } from "../words";
import { BlockQuestion } from "./question";
import { useBlocking } from "./use-blocked";

/** Block or Unblock, on the page of a chat with one person. */
export function BlockFromChat({ chat }: { chat: ChatView }) {
  const { nameOf, showSheet } = useMessages();
  const memberId = chat.first[0]!.memberId;
  const name = nameOf(memberId, chat.chatId);
  const { isBlocked, saving, unblock } = useBlocking(memberId, name);
  const { chatId } = chat;
  return (
    <div className="pt-2 [&_svg]:size-5 [&_svg]:shrink-0">
      <button
        type="button"
        disabled={saving}
        className={cn(row, !isBlocked && "text-danger-fg")}
        onClick={() =>
          isBlocked
            ? void unblock()
            : showSheet({
                Whole: () => (
                  <BlockQuestion chatId={chatId} memberId={memberId} />
                ),
              })
        }
      >
        <Ban aria-hidden />
        {`${isBlocked ? "Unblock" : "Block"} ${firstName(name)}`}
      </button>
    </div>
  );
}
