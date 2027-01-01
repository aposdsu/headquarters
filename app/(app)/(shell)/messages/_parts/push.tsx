"use client";

import { BellOff, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import type { ChatView, MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages, useModel } from "../context";
import type { Box, ScreenPart } from "../part";
import { askOnce, PushQuestion } from "../pushing/ask";

// Messages that notify nobody, and the question about notifications.

const COMMAND = "/silent ";
/** The chat whose "/silent" came with no message. */
const EMPTY = "silent-without-words";

function Quietly({ message, mine }: { message: MessageView; mine: boolean }) {
  if (!mine || !message.silent || message.gone) return null;
  return (
    <span
      className={cn(
        "order-1 flex items-center gap-1 self-end px-3 pt-0.5 text-fg-muted",
        TYPE.small,
      )}
    >
      <BellOff aria-hidden className="size-3.5" />
      Sent without a notification
    </span>
  );
}

function AboveBox({ chat, box }: { chat: ChatView; box: Box }) {
  const empty = useModel((state) => state.kept[EMPTY] === chat.chatId);
  return (
    <>
      <PushQuestion chat={chat} />
      {empty && box.text === COMMAND && (
        <p
          role="alert"
          className={cn(
            "flex items-start gap-1.5 px-4 pt-1.5 text-danger-fg",
            TYPE.body,
          )}
        >
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          Write your message after /silent.
        </p>
      )}
    </>
  );
}

function QuietButtons({ box }: { box: Box }) {
  const { nav } = useMessages();
  return (
    <>
      <Button variant="invisible" onClick={() => nav.closeSheet()}>
        Cancel
      </Button>
      <Button
        variant="primary"
        onClick={() => {
          nav.closeSheet();
          box.sendNow(box.text.trim(), { silent: true });
        }}
      >
        Send quietly
      </Button>
    </>
  );
}

export default {
  UnderMessage: Quietly,
  AboveBox,
  commands: [
    {
      order: 10,
      name: "silent",
      says: "Send without a notification",
      icon: BellOff,
      run({ box, rest, chat, model }) {
        const words = rest.trim();
        if (words) return box.sendNow(words, { silent: true });
        // Chosen from the list, or sent with nothing after it.
        const sent = box.text.trim() === COMMAND.trim();
        model.keep(EMPTY, sent ? chat.chatId : null);
        box.setText(COMMAND);
      },
    },
  ],
  onHoldSend: ({ box, showSheet }) =>
    showSheet({
      title: "Send without a notification?",
      body: (
        <p className={cn("pb-1", TYPE.body)}>
          People see it when they next open the app. It still shows as unread.
        </p>
      ),
      footer: <QuietButtons box={box} />,
    }),
  afterSend: ({ chat, model, service }) =>
    void askOnce(model, service, chat.chatId),
} satisfies ScreenPart;
