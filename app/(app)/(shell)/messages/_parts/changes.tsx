"use client";

import { Copy, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import type { ChatView, MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { now } from "@/server/clock";
import { canEdit, changingIn, changingOf, holdsFiles } from "../changing/model";
import { useMessages, useModel } from "../context";
import type { MessagesModel } from "../model";
import type { Choice, ScreenPart } from "../part";

// Copying a message's words, and editing or deleting your own.

type At = { chat: ChatView; message: MessageView };

const paused = (model: MessagesModel) => model.state.connection.is === "paused";

function copy(text: string) {
  // An insecure page has no clipboard.
  const copied = navigator.clipboard?.writeText(text) ?? Promise.reject();
  copied.then(
    () => toast.success("Copied."),
    () => toast.error("Couldn't copy. Try again."),
  );
}

function Edited({ message, mine }: At & { mine: boolean }) {
  if (message.editedAt === null) return null;
  return (
    <span
      className={cn(
        // Under the reactions, which reach over what's above them.
        "order-1 px-3 pt-0.5 text-fg-muted",
        TYPE.small,
        mine && "self-end",
      )}
    >
      Edited
    </span>
  );
}

/** The words whose 5 minutes ran out, now in the box to send as a new message. */
function TooLate({ chat }: { chat: ChatView }) {
  const { chatId } = chat;
  const late = useModel((state) => changingIn(state).tooLate[chatId]);
  const draft = useModel((state) => state.drafts[chatId]);
  if (!late || late !== draft) return null;
  return (
    <p role="alert" className={cn("px-4 pt-2 text-attention-fg", TYPE.body)}>
      It’s been more than 5 minutes, so that message can’t be changed. You can
      send this as a new one.
    </p>
  );
}

function DeleteQuestion() {
  return (
    <div className={cn("grid gap-2 pb-1", TYPE.body)}>
      <p>
        It’s deleted for everyone in the chat, and they see “Message deleted” in
        its place. Someone may already have read it.
      </p>
      <p>
        The app keeps it out of sight for 14 days in case someone reports it,
        then erases it.
      </p>
    </div>
  );
}

function DeleteButtons({ message }: { message: MessageView }) {
  const { model, nav } = useMessages();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button variant="invisible" onClick={() => nav.closeSheet()}>
        Cancel
      </Button>
      <Button
        variant="danger"
        busy={busy}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          await changingOf(model).remove(message);
          nav.closeSheet();
        }}
      >
        {busy ? "Deleting…" : "Delete message"}
      </Button>
    </>
  );
}

/** The newest message of theirs in this chat that can still be edited. */
function lastToEdit(chat: ChatView, model: MessagesModel) {
  const me = model.state.you?.memberId;
  const items = model.state.rooms[chat.chatId]?.items ?? [];
  const last = items.findLast(
    (item) => item.kind === "message" && item.from === me && !item.gone,
  );
  return me &&
    last?.kind === "message" &&
    canEdit(chat, last, true, now().getTime())
    ? last
    : null;
}

export default {
  UnderMessage: Edited,
  AboveBox: TooLate,
  options({ chat, message, mine, model, showSheet }) {
    const all: ({ order: number } & Choice)[] = [];
    if (canEdit(chat, message, mine, now().getTime()) && !paused(model))
      all.push({
        order: 20,
        label: "Edit",
        icon: Pencil,
        choose: () => changingOf(model).startEditing(message),
      });
    if (message.text.trim())
      all.push({
        order: 30,
        label: "Copy",
        icon: Copy,
        choose: () => copy(message.text),
      });
    if (mine && !paused(model))
      all.push({
        order: 90,
        label: "Delete",
        icon: Trash2,
        danger: true,
        choose: () =>
          showSheet({
            title: "Delete this message?",
            body: <DeleteQuestion />,
            footer: <DeleteButtons message={message} />,
            footerWeight: "equal",
          }),
      });
    return all;
  },
  takesBox({ chat, model }) {
    const { chatId } = chat;
    const editing = changingIn(model.state).editing[chatId];
    if (!editing) return null;
    const changing = changingOf(model);
    return {
      says: "Editing your message",
      icon: Pencil,
      text: editing.text,
      setText: (text) => changing.setEdited(chatId, text),
      saves: "Save",
      ready:
        !editing.saving &&
        (editing.text.trim() !== "" ||
          holdsFiles(model.state, chatId, editing.messageId)),
      save: () => void changing.saveEdited(chatId),
      cancel: () => changing.stopEditing(chatId),
      problem: null,
    };
  },
  onUpArrow({ chat, model }) {
    const last = paused(model) ? null : lastToEdit(chat, model);
    if (last) changingOf(model).startEditing(last);
    return last !== null;
  },
  rowSays: {
    order: 20,
    says({ chat, model }) {
      const editing = changingIn(model.state).editing[chat.chatId];
      return editing ? { lead: "Editing:", words: editing.text } : null;
    },
  },
} satisfies ScreenPart;
