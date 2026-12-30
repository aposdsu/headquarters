"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import type { ChapterChatRow } from "@/server/messages/chapter-chats";
import { chapterChats } from "../messages/chapter/hq";
import { NewChapterChat } from "../messages/chapter/new-chat";
import { WhoCanDoWhat } from "../messages/chapter/who-can-do";
import { DetailBox } from "./box";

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
    <DetailBox title="Chat">
      {chats.length === 0 ? (
        <div className="flex min-h-12 items-center gap-3 px-4 py-2">
          <span className="min-w-0 flex-1 text-fg-muted">None</span>
          <Button size="small" onClick={() => show(null)}>
            Create
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-border-muted">
          {chats.map((chat) => (
            <li
              key={chat.id}
              className="flex min-h-12 items-center gap-3 px-4 py-2"
            >
              <span className="min-w-0 flex-1 wrap-anywhere">
                {chats.length > 1 && <span className="block">{chat.name}</span>}
                <span className="block">
                  {chat.size === 1 ? "1 person" : `${chat.size} people`}
                </span>
              </span>
              <Button size="small" onClick={() => show(chat.id)}>
                Open
              </Button>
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
    </DetailBox>
  );
}
