"use client";

import { Users } from "lucide-react";
import { DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { ChapterChatRow } from "@/server/messages/chapter-chats";
import { people, shortDate } from "../words";
import type { ChapterChats } from "./hq";
import { Loading } from "./loading";
import { useAnswer } from "./use-answer";

const line =
  "-mx-4 box-content flex min-h-13 w-full items-center gap-3 px-4 py-1.5 text-left";
const pressed = "focus-inside hover:bg-control-hover";
const round =
  "flex size-[min(2.5rem,13vw)] shrink-0 items-center justify-center rounded-full bg-control-hover";

const WRITE = {
  everyone: "Everyone can write",
  admins: "Only group admins can write",
  some: "Some people can write",
};

/** "9 people · Everyone can write · You aren't in it". */
export const rowSays = (chat: ChapterChatRow, { inIt = true } = {}) =>
  [
    chat.waiting > 0
      ? `${people(chat.size)}, ${chat.waiting} more waiting for room`
      : people(chat.size),
    WRITE[chat.write],
    ...(inIt && !chat.inChat ? ["You aren't in it"] : []),
  ].join(" · ");

function Words({ label, note }: { label: string; note?: string }) {
  return (
    <span className="min-w-0 wrap-anywhere">
      <span className="block">{label}</span>
      {note && (
        <span className={cn("block text-fg-muted", TYPE.small)}>{note}</span>
      )}
    </span>
  );
}

const Icon = () => (
  <span className={round}>
    <Users aria-hidden className="size-5" />
  </span>
);

/** "Chapter chats": every one there is. */
export function EveryChapterChat({
  hq,
  timeZone,
  onNew,
  onOpen,
}: {
  hq: ChapterChats;
  timeZone: string;
  onNew: () => void;
  onOpen: (chatId: string) => void;
}) {
  const { answer: all, failed, again } = useAnswer(() => hq.list());
  return (
    <DialogContent title="Chapter chats" footer={null} changed={false}>
      <button type="button" className={cn(line, pressed)} onClick={onNew}>
        <Icon />
        <Words label="New chapter chat" />
      </button>
      {!all ? (
        <Loading what="the chapter's chats" failed={failed} onRetry={again} />
      ) : (
        <ul>
          {all.map((chat) => (
            <li key={chat.id}>
              {chat.readOnlyUntil !== null ? (
                <div className={line}>
                  <Icon />
                  <Words
                    label={chat.name}
                    note={`Deleted. Readable until ${shortDate(chat.readOnlyUntil, timeZone)}.`}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  className={cn(line, pressed)}
                  onClick={() => onOpen(chat.id)}
                >
                  <Icon />
                  <Words label={chat.name} note={rowSays(chat)} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
        Opening one here shows who can do what, not its messages.
      </p>
    </DialogContent>
  );
}
