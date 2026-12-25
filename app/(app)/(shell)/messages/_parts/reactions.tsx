"use client";

import { SmilePlus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { may } from "@/lib/messages/may";
import type { ChatView, MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import {
  changingIn,
  changingOf,
  pillsOf,
  QUICK,
  withYours,
  yoursIn,
} from "../changing/model";
import { PersonPhoto } from "../chat-photo";
import { useMessages, useModel } from "../context";
import { EmojiDialog } from "../emoji/choose";
import type { MessagesModel } from "../model";
import type { ScreenPart } from "../part";
import { shortName } from "../words";

// Reacting to a message with one emoji, and who did.

type At = { chat: ChatView; message: MessageView };

const canReact = (chat: ChatView, model: MessagesModel) =>
  model.state.connection.is !== "paused" && may(chat.you, chat, "react");

/** Its reactions as this member just left them, before the service has answered. */
function useReactions({ id, reactions }: MessageView) {
  const { me } = useMessages();
  const waiting = useModel((state) => changingIn(state).reacting[id]);
  return waiting === undefined ? reactions : withYours(reactions, me, waiting);
}

/** Any emoji at all, after "More emoji". */
function AnyEmoji({ message }: { message: MessageView }) {
  const { model, me, nav } = useMessages();
  return (
    <EmojiDialog
      title="React"
      onChoose={(emoji) => {
        nav.closeSheet();
        void changingOf(model).react(message, me, emoji);
      }}
    />
  );
}

function Quick({ chat, message, close }: At & { close: () => void }) {
  const { model, me, showSheet } = useMessages();
  const yours = yoursIn(useReactions(message), me);
  if (!canReact(chat, model)) return null;
  return (
    <div
      role="group"
      aria-label="React"
      className="flex max-w-full shrink-0 animate-in overflow-x-auto rounded-full border border-border-default bg-popover p-1 shadow-overlay duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] fade-in-0 zoom-in-90 motion-reduce:animate-none"
    >
      {QUICK.map((emoji) => (
        <button
          key={emoji}
          type="button"
          aria-label={`React ${emoji}`}
          aria-pressed={yours === emoji}
          onClick={() => {
            close();
            void changingOf(model).react(message, me, emoji);
          }}
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-full text-[1.5625rem] leading-none focus-inside hover:bg-control-hover",
            yours === emoji && "bg-accent-muted",
          )}
        >
          {emoji}
        </button>
      ))}
      <button
        type="button"
        aria-label="More emoji"
        aria-haspopup="dialog"
        onClick={() => {
          close();
          showSheet({ Whole: () => <AnyEmoji message={message} /> });
        }}
        className="flex size-11 shrink-0 items-center justify-center rounded-full text-fg-muted focus-inside hover:bg-control-hover"
      >
        <SmilePlus aria-hidden className="size-5.5" />
      </button>
    </div>
  );
}

function Pills({ chat, message, mine }: At & { mine: boolean }) {
  const { me, showSheet } = useMessages();
  const reactions = useReactions(message);
  if (reactions.length === 0) return null;
  const { shown, more } = pillsOf(reactions, me);
  const open = (emoji: string) =>
    showSheet({
      title: "Reactions",
      body: (
        <WhoReacted chatId={chat.chatId} messageId={message.id} first={emoji} />
      ),
    });
  const pill =
    "relative flex h-6.5 items-center gap-1 rounded-full border px-2 text-sm before:absolute before:-inset-x-0.5 before:-inset-y-[0.5625rem]";
  return (
    <div
      className={cn(
        "z-1 mx-2 -mt-1.5 mb-0.5 flex flex-wrap gap-1",
        mine && "justify-end",
      )}
    >
      {shown.map(({ emoji, memberIds }) => {
        const yours = memberIds.includes(me);
        const count = memberIds.length;
        return (
          <button
            key={emoji}
            type="button"
            aria-label={`${emoji} ${count}${yours ? ", including you" : ""}`}
            onClick={() => open(emoji)}
            className={cn(
              pill,
              yours
                ? "border-accent-emphasis bg-accent-muted"
                : "border-border-default bg-canvas",
            )}
          >
            <span aria-hidden>{emoji}</span>
            <span aria-hidden className="text-xs font-semibold tabular-nums">
              {count}
            </span>
          </button>
        );
      })}
      {more > 0 && (
        <button
          type="button"
          aria-label={`+${more}, all ${reactions.length} kinds of reaction`}
          onClick={() => open(reactions[0]!.emoji)}
          className={cn(
            pill,
            "border-border-default bg-canvas text-xs font-semibold",
          )}
        >
          +{more}
        </button>
      )}
    </div>
  );
}

/** Everyone who reacted, one emoji at a time. It follows the message while it's open. */
function WhoReacted({
  chatId,
  messageId,
  first,
}: {
  chatId: string;
  messageId: string;
  first: string;
}) {
  const chat = useModel((state) => state.chats[chatId]);
  const message = useModel((state) =>
    state.rooms[chatId]?.items.find((item) => item.id === messageId),
  );
  if (!chat || message?.kind !== "message") return <NoneLeft />;
  return <Who chat={chat} message={message} first={first} />;
}

const NoneLeft = () => (
  <p className={cn("pb-2 text-fg-muted", TYPE.body)}>No reactions.</p>
);

function Who({ chat, message, first }: At & { first: string }) {
  const { model, me, nameOf, nav } = useMessages();
  const reactions = useReactions(message);
  const [chosen, setChosen] = useState(first);
  const one =
    reactions.find(({ emoji }) => emoji === chosen) ?? reactions.at(0);
  if (!one) return <NoneLeft />;
  const yours = one.memberIds.includes(me);
  const ids = [...one.memberIds].sort(
    (a, b) => Number(b === me) - Number(a === me),
  );
  const names = ids.map((id) => nameOf(id, chat.chatId));
  return (
    <>
      <div
        role="group"
        aria-label="Reactions"
        className="flex gap-2 overflow-x-auto pb-3"
      >
        {reactions.map(({ emoji, memberIds }) => (
          <button
            key={emoji}
            type="button"
            aria-pressed={emoji === one.emoji}
            aria-label={`${emoji} ${memberIds.length}`}
            onClick={() => setChosen(emoji)}
            className={cn(
              "flex min-h-11 shrink-0 items-center gap-2 rounded-full border-2 px-3.5 font-semibold focus-inside",
              emoji === one.emoji
                ? "border-accent-emphasis bg-accent-muted"
                : "border-transparent bg-control-hover",
            )}
          >
            <span className="text-xl leading-none">{emoji}</span>
            {memberIds.length}
          </button>
        ))}
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(4.25rem,1fr))] gap-x-1.5 gap-y-3.5 pb-2">
        {ids.map((id, i) => (
          <li
            key={id}
            className={cn(
              "grid justify-items-center gap-1.5 text-center",
              TYPE.small,
            )}
          >
            <PersonPhoto memberId={id} size="row" />
            <span aria-hidden>
              {id === me ? "You" : shortName(names[i]!, names)}
            </span>
            <span className="sr-only">{id === me ? "You" : names[i]}</span>
          </li>
        ))}
      </ul>
      {canReact(chat, model) && (
        <div className="flex justify-end pt-3">
          <Button
            onClick={() => {
              nav.closeSheet();
              void changingOf(model).react(message, me, one.emoji);
            }}
          >
            {yours ? "Remove yours" : `React with ${one.emoji}`}
          </Button>
        </div>
      )}
    </>
  );
}

export default {
  AboveOptions: Quick,
  UnderMessage: Pills,
  onDoubleTap({ chat, message, model }) {
    const me = model.state.you?.memberId;
    if (me && canReact(chat, model))
      void changingOf(model).react(message, me, "❤️");
  },
} satisfies ScreenPart;
