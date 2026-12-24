"use client";

import { Shield, SquarePen } from "lucide-react";
import { useEffect, useState } from "react";
import { may } from "@/lib/messages/may";
import type { ChatView } from "@/lib/messages/shapes";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { useMessages } from "../context";
import type { Tools } from "../part";
import { row } from "../people/list";
import { EditGroup } from "../people/settings";
import { some } from "../words";
import { ALL_CURRENT } from "./audience";
import { EveryChapterChat } from "./every-chat";
import { NewChapterChat } from "./new-chat";
import { WhoCanDoWhat } from "./who-can-do";

// A chapter chat's own lines on its page, and the sheets that open over
// Messages.

/** Whether this member can change who a chat is for and what it lets people do. */
const runs = (chat: ChatView, { service }: Tools) =>
  chat.readOnly === null &&
  chat.you.inChat &&
  service?.chapter !== undefined &&
  (chat.you.isAdmin || service.chapter.manages);

const edits = (chat: ChatView, { service }: Tools) =>
  service?.chapter !== undefined && may(chat.you, chat, "edit");

export const hasSettings = (chat: ChatView, tools: Tools) =>
  chat.kind === "chapter" && (runs(chat, tools) || edits(chat, tools));

export function ChapterSettings({ chat }: { chat: ChatView }) {
  const { showSheet, model, service } = useMessages();
  const tools = { model, showSheet, service };
  const { chatId } = chat;
  return (
    <div className="pt-2 [&_svg]:size-5 [&_svg]:shrink-0">
      {runs(chat, tools) && (
        <button
          type="button"
          className={row}
          onClick={() =>
            showSheet({ Whole: () => <Permissions chatId={chatId} /> })
          }
        >
          <Shield aria-hidden />
          Who can do what
        </button>
      )}
      {edits(chat, tools) && (
        <button
          type="button"
          className={row}
          onClick={() =>
            showSheet({ Whole: () => <EditGroup chatId={chatId} /> })
          }
        >
          <SquarePen aria-hidden />
          Edit name, photo and description
        </button>
      )}
    </div>
  );
}

/** Above the people in a chapter chat: what it's for. */
export function WhatItIsFor({ chat }: { chat: ChatView }) {
  const { service } = useMessages();
  const [names, setNames] = useState<readonly string[]>([]);
  const { chatId, everyone, size } = chat;
  const hq = service?.chapter;
  useEffect(() => {
    if (everyone || !hq) return;
    let stale = false;
    // Without an answer it leaves that part out. Asked again as people change,
    // since what it's for may have.
    void hq.isFor(chatId).then(
      (found) => {
        if (!stale) setNames(found);
      },
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [hq, chatId, everyone, size]);
  const what = everyone ? ALL_CURRENT : some(names);
  return (
    <p className={cn("px-4 pt-4 text-fg-muted", TYPE.small)}>
      {what && `${what}. `}
      {
        "People are added and taken out as HQ's groups, positions and account types change."
      }
    </p>
  );
}

function Permissions({ chatId, named }: { chatId: string; named?: boolean }) {
  const { me, nav, service, timeZone } = useMessages();
  if (!service?.chapter) return null;
  return (
    <WhoCanDoWhat
      hq={service.chapter}
      chatId={chatId}
      named={named}
      me={me}
      timeZone={timeZone}
      onClose={() => nav.closeSheet()}
    />
  );
}

export function NewChat() {
  const { nav, service } = useMessages();
  if (!service?.chapter) return null;
  return (
    <NewChapterChat
      hq={service.chapter}
      onMade={(chatId) =>
        chatId ? nav.go({ chatId, about: false }) : nav.closeSheet()
      }
    />
  );
}

export function EveryChat() {
  const { service, showSheet, timeZone } = useMessages();
  if (!service?.chapter) return null;
  return (
    <EveryChapterChat
      hq={service.chapter}
      timeZone={timeZone}
      onNew={() => showSheet({ Whole: NewChat })}
      onOpen={(chatId) =>
        showSheet({ Whole: () => <Permissions chatId={chatId} named /> })
      }
    />
  );
}
