"use client";

import { Bell, Eye } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages, useModel, useTools } from "./context";
import { NewMessage } from "./new-message";
import { inOrder, type Box, type PartSheet } from "./part";

// The sheets over Messages: from the bottom on phones, a dialog on wider
// screens. Each is a step in the history, so Back closes it.

export const line =
  "-mx-4 box-content flex min-h-13 w-full items-center gap-3.5 px-4 py-1.5 text-left focus-inside hover:bg-control-hover [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:text-fg-muted";

export function Words({ label, note }: { label: string; note?: string }) {
  return (
    <span className="min-w-0">
      <span className="block">{label}</span>
      {note && (
        <span className={cn("block text-fg-muted", TYPE.small)}>{note}</span>
      )}
    </span>
  );
}

export function Sheets({
  extra,
}: {
  /** What a part opened. */
  extra: PartSheet | null;
}) {
  const { nav } = useMessages();
  const { sheet, closeSheet } = nav;
  const chatId = nav.view.chatId;
  const chat = useModel((state) => (chatId ? state.chats[chatId] : undefined));
  // New message starts afresh each time it opens, and keeps still as it closes.
  const [last, setLast] = useState(sheet);
  const [times, setTimes] = useState(0);
  if (sheet !== last) {
    setLast(sheet);
    if (sheet === "new") setTimes(times + 1);
  }
  const props = (name: string, there = true) => ({
    open: sheet === name && there,
    onOpenChange: (open: boolean) => {
      if (!open) closeSheet();
    },
  });
  return (
    <>
      <Dialog {...props("new")}>
        <NewMessage key={times} />
      </Dialog>
      <Dialog {...props("settings")}>
        <DialogContent title="Message settings" footer={null} changed={false}>
          <Settings />
        </DialogContent>
      </Dialog>
      <Dialog {...props("plus", Boolean(chat))}>
        <DialogContent
          title="Add to your message"
          footer={null}
          changed={false}
        >
          {chat && <Plus chat={chat} />}
        </DialogContent>
      </Dialog>
      <Dialog {...props("extra", extra !== null)}>
        {extra && "Whole" in extra ? (
          <extra.Whole />
        ) : (
          <DialogContent
            title={extra?.title ?? ""}
            footer={extra?.footer ?? null}
            footerWeight={extra?.footerWeight}
          >
            {extra?.body}
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function Settings() {
  const { parts } = useMessages();
  const tools = useTools();
  const more = inOrder(parts.map((part) => part.settings?.(tools)));
  return (
    <>
      <Link href="/settings/privacy" className={line}>
        <Eye aria-hidden />
        <Words
          label="Privacy"
          note="Seen, typing, the green dot, event chats, and people you blocked"
        />
      </Link>
      <Link href="/settings/notifications" className={line}>
        <Bell aria-hidden />
        <Words label="Notifications" note="Phone, computer and email" />
      </Link>
      {more.map(({ label, note, icon: Icon, choose }) => (
        <button key={label} type="button" onClick={choose} className={line}>
          <Icon aria-hidden />
          <Words label={label} note={note} />
        </button>
      ))}
    </>
  );
}

function Plus({ chat }: { chat: ChatView }) {
  const { model, parts, nav } = useMessages();
  const tools = useTools();
  const { chatId } = chat;
  const box: Box = {
    text: model.state.drafts[chatId] ?? "",
    setText: (text) => model.setDraft(chatId, text),
    insert: (words) =>
      model.setDraft(chatId, (model.state.drafts[chatId] ?? "") + words),
    cursor: () => model.state.drafts[chatId]?.length ?? 0,
    send: (text, extras) => model.send(chatId, text, extras),
    sendNow: (text, extras) => model.send(chatId, text, extras),
    focus: () => {},
  };
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))] pt-1 pb-2">
      {inOrder(parts.map((part) => part.plus)).map(
        ({ label, icon: Icon, choose }) => (
          <button
            key={label}
            type="button"
            onClick={() => {
              choose({ chat, box, ...tools });
              nav.closeSheet("plus");
            }}
            className={cn(
              "flex flex-col items-center gap-2 rounded-md py-2 focus-inside",
              TYPE.small,
            )}
          >
            <span className="flex size-14 items-center justify-center rounded-full bg-control-hover">
              <Icon aria-hidden className="size-5.5" />
            </span>
            {label}
          </button>
        ),
      )}
    </div>
  );
}
