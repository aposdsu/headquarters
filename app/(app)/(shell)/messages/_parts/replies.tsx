"use client";

import { Reply, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { TYPE } from "@/components/ui/type";
import { may } from "@/lib/messages/may";
import type { ChatView, MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages, useModel } from "../context";
import type { MessagesModel, State } from "../model";
import type { Box, ScreenPart } from "../part";
import { Quoted } from "../quoted";
import { messageSays } from "../words";

// Replying to one message.

/** The message being replied to in each chat, kept only while the page is open. */
type Replying = Readonly<
  Record<string, { message: MessageView; turn: number } | null>
>;

const KEPT = "replying";
const NONE: Replying = {};
const replyingIn = (state: State): Replying =>
  (state.kept[KEPT] as Replying | undefined) ?? NONE;

const set = (model: MessagesModel, chatId: string, to: Replying[string]) =>
  model.keep(KEPT, { ...replyingIn(model.state), [chatId]: to });

let turns = 0;
const reply = (model: MessagesModel, message: MessageView) =>
  set(model, message.chatId, { message, turn: ++turns });

const canReply = (chat: ChatView, model: MessagesModel) =>
  model.state.connection.is !== "paused" && may(chat.you, chat, "write");

function ReplyingTo({ chat, box }: { chat: ChatView; box: Box }) {
  const { model, me, nameOf, says } = useMessages();
  const { chatId } = chat;
  const replying = useModel((state) => replyingIn(state)[chatId]);
  const turn = replying?.turn ?? 0;
  // One that was there when the chat opened leaves the focus where it is.
  const seen = useRef(turn);
  useEffect(() => {
    if (turn > seen.current) box.focus();
    seen.current = Math.max(turn, seen.current);
  }, [turn, box]);

  if (!replying) return null;
  const { message } = replying;
  const name =
    message.from === me ? "yourself" : nameOf(message.from, message.chatId);
  return (
    <div className={cn("flex items-center gap-2.5 pt-2 pr-2 pl-4", TYPE.body)}>
      <Reply aria-hidden className="size-4.5 shrink-0 text-fg-muted" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{`Replying to ${name}`}</p>
        <p className="truncate text-fg-muted">{messageSays(message, says)}</p>
      </div>
      <button
        type="button"
        aria-label="Cancel reply"
        onClick={() => {
          set(model, chatId, null);
          box.focus();
        }}
        className="flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-control-hover"
      >
        <X aria-hidden className="size-4.5" />
      </button>
    </div>
  );
}

export default {
  start: (model) =>
    model.onEvent((event) => {
      // This member deleted the chat for themselves, here or on another device:
      // nothing said until then can be answered.
      const cleared =
        event.type === "list"
          ? (event.cleared ?? [])
          : event.type === "changed" && event.chat?.you.deleted
            ? [{ chatId: event.chatId, upTo: Infinity }]
            : [];
      for (const { chatId, upTo } of cleared) {
        const replying = replyingIn(model.state)[chatId];
        if (replying && replying.message.n <= upTo) set(model, chatId, null);
      }
      // Edited or deleted meanwhile: its old words leave the screen here too.
      const now =
        event.type === "changed"
          ? event.messages
          : event.type === "chat"
            ? event.items
            : [];
      for (const message of now) {
        if (message.kind !== "message") continue;
        const replying = replyingIn(model.state)[message.chatId];
        if (replying?.message.id === message.id)
          set(model, message.chatId, { ...replying, message });
      }
    }),
  holds: [
    {
      order: 10,
      place: "above",
      has: (message) => message.replyTo !== null,
      Show: ({ chat, message, mine }) => (
        <Quoted chatId={chat.chatId} quote={message.replyTo!} mine={mine} />
      ),
    },
  ],
  options: ({ chat, message, model }) =>
    canReply(chat, model)
      ? [
          {
            order: 10,
            label: "Reply",
            icon: Reply,
            choose: () => reply(model, message),
          },
        ]
      : [],
  swipeRight: ({ chat, message, model }) =>
    canReply(chat, model)
      ? { icon: Reply, choose: () => reply(model, message) }
      : null,
  AboveBox: ReplyingTo,
  sendsWith({ chat, model }) {
    const replying = replyingIn(model.state)[chat.chatId];
    return replying ? { replyTo: replying.message.id } : null;
  },
  afterSend: ({ chat, model }) => set(model, chat.chatId, null),
} satisfies ScreenPart;
