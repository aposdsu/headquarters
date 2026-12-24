"use client";

import { ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { ChapterChatRow } from "@/server/messages/chapter-chats";
import { rowSays } from "../../messages/chapter/every-chat";
import { chapterChats } from "../../messages/chapter/hq";
import { NewChapterChat } from "../../messages/chapter/new-chat";
import { WhoCanDoWhat } from "../../messages/chapter/who-can-do";

const HQ = chapterChats(true);

/**
 * A group's "Chat" box, for people with "Manage chapter chats": the chats for
 * it, which open their settings, or making one.
 */
export function GroupChat({
  group,
  chats,
  me,
  timeZone,
}: {
  group: { id: string; name: string };
  chats: ChapterChatRow[];
  me: string;
  timeZone: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  /** Which chat's settings it is, or a new chat. Kept as it closes. */
  const [chatId, setChatId] = useState<string | null>(null);
  // Each opening starts afresh.
  const [times, setTimes] = useState(0);
  const show = (which: string | null) => {
    setChatId(which);
    setTimes(times + 1);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    router.refresh();
  };
  return (
    <section
      aria-labelledby="group-chat"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex min-h-12 items-center border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 id="group-chat" className={TYPE.sectionTitle}>
          Chat
        </h2>
      </div>
      {chats.length === 0 ? (
        <div className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center">
          <p className={cn("min-w-0 flex-1 text-fg-muted", TYPE.small)}>
            Make a chat for whoever is in this group. It keeps up as people join
            and leave.
          </p>
          <Button onClick={() => show(null)}>Make a chat</Button>
        </div>
      ) : (
        <ul>
          {chats.map((chat) => (
            <li
              key={chat.id}
              className="border-t border-border-muted first:border-0"
            >
              <button
                type="button"
                onClick={() => show(chat.id)}
                className="flex min-h-14 w-full items-center gap-2 px-4 py-2 text-left focus-inside hover:bg-control-hover"
              >
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <span className={cn(TYPE.itemTitle, "block")}>
                    {chat.name}
                  </span>
                  <span className={cn("block text-fg-muted", TYPE.small)}>
                    {rowSays(chat, { inIt: false })}
                  </span>
                </span>
                <ChevronRight aria-hidden className="size-4 text-fg-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => (next ? setOpen(true) : close())}
      >
        {chatId ? (
          <WhoCanDoWhat
            key={times}
            hq={HQ}
            chatId={chatId}
            named
            me={me}
            timeZone={timeZone}
            onClose={close}
          />
        ) : (
          <NewChapterChat
            key={times}
            hq={HQ}
            startsWith={group}
            onMade={close}
          />
        )}
      </Dialog>
    </section>
  );
}
