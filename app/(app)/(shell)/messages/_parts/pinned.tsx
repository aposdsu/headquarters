"use client";

import { Pin, PinOff } from "lucide-react";
import { toast } from "sonner";
import { TYPE } from "@/components/ui/type";
import { withUndo } from "@/components/ui/undo";
import { may } from "@/lib/messages/may";
import type { ChatView, Quote } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { refusedSays } from "../changing/limits";
import { OFFLINE } from "../changing/model";
import { useMessages, useModel } from "../context";
import type { MessagesModel } from "../model";
import type { ScreenPart } from "../part";
import { goTo, useQuoted } from "../quoted";
import { wayBackIn } from "../searching/model";

// The one message pinned in a chat, for everyone in it.

/**
 * Pins this message, or none. With "undo" it takes back pinning it: only the
 * service knows what that took the place of. With "again" it takes back
 * unpinning it, unless someone has pinned another since. Says why when it can't,
 * and answers whether it did.
 */
async function set(
  model: MessagesModel,
  chatId: string,
  messageId: string | null,
  back?: "undo" | "again",
): Promise<boolean> {
  if (model.state.connection.is !== "open") {
    toast.error(OFFLINE);
    return false;
  }
  const answer = await model.ask({
    type: "pin",
    chatId,
    messageId,
    ...(back && { [back]: true }),
  });
  if (answer?.type === "done") return true;
  const what = messageId && back !== "undo" ? "pin" : "unpin";
  toast.error(
    refusedSays(model, answer, `Couldn't ${what} the message. Try again.`),
  );
  return false;
}

async function pin(
  model: MessagesModel,
  chatId: string,
  messageId: string | null,
) {
  const before = model.state.chats[chatId]?.pinned?.messageId ?? null;
  if (!(await set(model, chatId, messageId))) return;
  toast.success(
    !messageId
      ? "Unpinned for everyone."
      : before
        ? "Pinned for everyone, in place of the last one."
        : "Pinned for everyone in the chat.",
    withUndo(
      () =>
        void (messageId
          ? set(model, chatId, messageId, "undo")
          : set(model, chatId, before, "again")),
    ),
  );
}

function PinnedBar({ chat }: { chat: ChatView }) {
  // The way back to a search takes its place.
  const wayBack = useModel((state) => wayBackIn(state, chat.chatId));
  return (
    chat.pinned &&
    wayBack === null && <Bar chatId={chat.chatId} quote={chat.pinned} />
  );
}

function Bar({ chatId, quote }: { chatId: string; quote: Quote }) {
  const { model } = useMessages();
  const quoted = useQuoted(chatId, quote);
  const look = cn(
    "flex min-h-11 w-full shrink-0 items-center gap-2.5 border-b border-border-default bg-canvas-subtle px-4 text-left",
    TYPE.body,
  );
  const mark = (
    <>
      <Pin aria-hidden className="size-4 shrink-0 text-fg-muted" />
      <span className="sr-only">Pinned: </span>
    </>
  );
  if ("why" in quoted)
    return (
      <p className={look}>
        {mark}
        <span className="truncate">{quoted.why}</span>
      </p>
    );
  return (
    <button
      type="button"
      onClick={() => void goTo(model, chatId, quote.messageId)}
      className={cn(look, "focus-inside hover:bg-control-hover")}
    >
      {mark}
      <span className="truncate">
        <span className="font-semibold">{quoted.from}</span> {quoted.words}
      </span>
    </button>
  );
}

export default {
  UnderHeader: PinnedBar,
  options({ chat, message, model }) {
    if (model.state.connection.is === "paused" || !may(chat.you, chat, "pin"))
      return [];
    const { chatId, pinned } = chat;
    const isPinned = pinned?.messageId === message.id;
    return [
      {
        order: 50,
        label: isPinned
          ? "Unpin for everyone"
          : pinned
            ? "Replace the pinned message"
            : "Pin for everyone",
        icon: isPinned ? PinOff : Pin,
        choose: () => void pin(model, chatId, isPinned ? null : message.id),
      },
    ];
  },
} satisfies ScreenPart;
