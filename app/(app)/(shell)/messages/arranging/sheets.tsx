"use client";

import { Bell, BellOff, Clock } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogContent } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages, useModel, useNow } from "../context";
import { line, Words } from "../sheets";
import {
  chatName,
  isYourself,
  clockTime,
  dayAndTime,
  firstName,
  tomorrowMorning,
  untilTime,
} from "../words";
import { deleteChat, mute, unmute } from "./model";

// The questions about a chat on a member's own list: for how long to mute it,
// and whether to delete it.

const HOUR = 60 * 60_000;

export function MuteSheet({ chatId }: { chatId: string }) {
  const { model, nav, timeZone } = useMessages();
  const chat = useModel((state) => state.chats[chatId]);
  const now = useNow();
  const [mentions, setMentions] = useState(chat?.you.mentionsThrough ?? true);
  if (!chat) return null;
  const { mutedUntil } = chat.you;
  const inAnHour = now + HOUR;
  const tomorrow = tomorrowMorning(now, timeZone);
  const choose = (until: number | "for-good") => {
    nav.closeSheet();
    void mute({ model }, chat, until, mentions, timeZone);
  };
  return (
    <DialogContent
      title={
        mutedUntil === null
          ? `Mute ${chatName(chat)}?`
          : mutedUntil === "for-good"
            ? "Muted until you unmute it"
            : `Muted until ${untilTime(mutedUntil, now, timeZone)}`
      }
      footer={null}
      changed={false}
    >
      {mutedUntil !== null && (
        <div className="mb-1 border-b border-border-muted pb-1">
          <button
            type="button"
            className={line}
            onClick={() => {
              nav.closeSheet();
              void unmute({ model }, chat);
            }}
          >
            <Bell aria-hidden />
            <Words label="Unmute" />
          </button>
        </div>
      )}
      <button type="button" className={line} onClick={() => choose(inAnHour)}>
        <Clock aria-hidden />
        <Words
          label="For 1 hour"
          note={`Until ${clockTime(inAnHour, timeZone)}`}
        />
      </button>
      <button type="button" className={line} onClick={() => choose(tomorrow)}>
        <Clock aria-hidden />
        <Words label="Until tomorrow" note={dayAndTime(tomorrow, timeZone)} />
      </button>
      <button type="button" className={line} onClick={() => choose("for-good")}>
        <BellOff aria-hidden />
        <Words label="Until I unmute it" />
      </button>
      {chat.kind !== "direct" && (
        <label className="mt-1 flex min-h-13 items-center justify-between gap-3.5 border-t border-border-muted pt-1">
          <span>{"Notify me of mentions"}</span>
          <Switch
            checked={mentions}
            onCheckedChange={(on) => {
              setMentions(on);
              // Muted already, so it's saved as it's changed.
              if (mutedUntil !== null)
                void model.ask({
                  type: "mute",
                  chatId,
                  until: mutedUntil,
                  mentions: on,
                });
            }}
          />
        </label>
      )}
      <p className={cn("mt-2 pb-1 text-fg-muted", TYPE.small)}>
        {"No other notifications or unread count. Others aren't told."}
      </p>
    </DialogContent>
  );
}

function DeleteQuestion({ chat }: { chat: ChatView }) {
  const name = chatName(chat);
  const direct = chat.kind === "direct";
  return (
    <div className={cn("grid gap-2 pb-1", TYPE.body)}>
      <p>
        {isYourself(chat)
          ? "Your chat with yourself is deleted, and you can't get it back."
          : `Your copy of ${direct ? `your chat with ${name}` : `“${name}”`} is deleted, and you can't get it back. ${direct ? `${firstName(name)} keeps theirs` : "Everyone else keeps theirs"}.`}
      </p>
      {!isYourself(chat) && (
        <>
          {chat.you.inChat && (
            <p>
              {`${direct ? "" : "You stay in it. "}If someone writes, it comes back with only the new messages.`}
            </p>
          )}
          <p>If something in it should be reported, do that first.</p>
        </>
      )}
    </div>
  );
}

function DeleteButtons({ chat }: { chat: ChatView }) {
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
          await deleteChat({ model, nav }, chat);
          nav.closeSheet();
        }}
      >
        {busy ? "Deleting…" : "Delete chat"}
      </Button>
    </>
  );
}

/** The question before a chat is deleted for this member. */
export const deleteSheet = (chat: ChatView) => ({
  title: isYourself(chat) ? "Delete this chat?" : "Delete this chat for you?",
  body: <DeleteQuestion chat={chat} />,
  footer: <DeleteButtons chat={chat} />,
  footerWeight: "equal" as const,
});
