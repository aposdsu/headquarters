"use client";

import { Link2, MessageSquare } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { TYPE } from "@/components/ui/type";
import type { MessagesEvent } from "@/lib/messages/contract";
import {
  itemsOf,
  type LinkItem,
  type MediaItem,
  type MediaKind,
} from "@/lib/messages/media-items";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages, useModel, useNow } from "../context";
import { CouldNotLoad, StillLoading } from "../states";
import { clockTime, dayName } from "../words";
import { showInChat } from "./model";

// Media, on a chat's page: its photos, links and files, 30 at a time.

const KINDS: readonly { kind: MediaKind; label: string }[] = [
  { kind: "photos", label: "Photos" },
  { kind: "links", label: "Links" },
  { kind: "files", label: "Files" },
];

export function Media({ chat: { chatId } }: { chat: ChatView }) {
  const { nav } = useMessages();
  const { about } = nav.view;
  const [kind, setKind] = useState<MediaKind>("photos");
  // The page stays drawn when it's closed. Nothing is asked for until it opens,
  // and it's asked for again each time.
  const [visit, setVisit] = useState({ about, count: about ? 1 : 0 });
  if (visit.about !== about)
    setVisit({ about, count: visit.count + (about ? 1 : 0) });
  return (
    <>
      <div
        role="group"
        aria-label="Show"
        className="flex flex-wrap gap-2 px-4 pt-3.5 pb-2.5"
      >
        {KINDS.map((one) => (
          <button
            key={one.kind}
            type="button"
            aria-pressed={kind === one.kind}
            onClick={() => setKind(one.kind)}
            className={cn(
              "relative min-h-9 rounded-full bg-control-hover px-3.5 font-semibold before:absolute before:inset-x-0 before:-inset-y-1 aria-pressed:bg-accent-muted aria-pressed:text-link",
              TYPE.small,
            )}
          >
            {one.label}
          </button>
        ))}
      </div>
      {visit.count > 0 && (
        <Items key={`${kind} ${visit.count}`} chatId={chatId} kind={kind} />
      )}
    </>
  );
}

/** What's listed after something happened, so nothing stays that's out of sight. */
function after(
  items: readonly MediaItem[],
  event: MessagesEvent,
  { chatId, kind }: { chatId: string; kind: MediaKind },
): readonly MediaItem[] {
  switch (event.type) {
    case "you":
      return items.filter(({ from }) => !event.you.blocked.includes(from));
    case "message":
      return event.item.kind === "message" && event.item.chatId === chatId
        ? [...itemsOf(kind, event.item), ...items]
        : items;
    case "changed": {
      if (event.chatId !== chatId) return items;
      if (event.chat?.you.deleted) return [];
      let next = items;
      for (const message of event.messages) {
        const at = next.findIndex((item) => item.messageId === message.id);
        if (at === -1) continue;
        next = next.filter((item) => item.messageId !== message.id);
        next = next.toSpliced(at, 0, ...itemsOf(kind, message));
      }
      return next;
    }
    default:
      return items;
  }
}

function Items({ chatId, kind }: { chatId: string; kind: MediaKind }) {
  const { model } = useMessages();
  const connected = useModel((state) => state.connection.is === "open");
  const [items, setItems] = useState<readonly MediaItem[]>([]);
  const [load, setLoad] = useState<"loading" | "more" | "done" | "failed">(
    "loading",
  );
  /** Goes up with each question, so an answer to an earlier one is let go. */
  const turn = useRef(0);

  const ask = useCallback(
    (before: string | null) => {
      const mine = (turn.current += 1);
      void model.ask({ type: "media", chatId, kind, before }).then((event) => {
        if (turn.current !== mine) return;
        if (event?.type !== "media") return setLoad("failed");
        setItems((some) => (before ? [...some, ...event.items] : event.items));
        setLoad(event.more ? "more" : "done");
      });
    },
    [model, chatId, kind],
  );

  // Again once it's back from a lost connection, which it heard nothing during.
  useEffect(() => {
    if (connected) ask(null);
    return () => void (turn.current += 1);
  }, [connected, ask]);
  useEffect(
    () =>
      model.onEvent((event) =>
        setItems((some) => after(some, event, { chatId, kind })),
      ),
    [model, chatId, kind],
  );

  if (load === "failed")
    return (
      <CouldNotLoad
        what={`the ${kind}`}
        onRetry={() => {
          setLoad("loading");
          ask(null);
        }}
      />
    );
  const last = items.at(-1)?.messageId ?? null;
  return (
    <>
      {items.length > 0 && (
        <ul aria-label="Links">
          {items.map(
            (item) =>
              item.kind === "link" && (
                <LinkRow
                  key={`${item.messageId} ${item.card.address}`}
                  chatId={chatId}
                  item={item}
                />
              ),
          )}
        </ul>
      )}
      {load === "done" && items.length === 0 && (
        <p className="px-7 py-6 text-center text-fg-muted">{`No ${kind} yet.`}</p>
      )}
      {load === "loading" && items.length === 0 && (
        <StillLoading slow={false} what={`Loading ${kind}…`} />
      )}
      {load === "more" && (
        <More key={last} what={kind} onSeen={() => ask(last)} />
      )}
    </>
  );
}

function LinkRow({ chatId, item }: { chatId: string; item: LinkItem }) {
  const { model, nav, me, nameOf, timeZone } = useMessages();
  const now = useNow();
  const { messageId, from, at, card } = item;
  return (
    <li className="flex items-center pr-2.5">
      <a
        href={card.address}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-h-14 min-w-0 flex-1 items-center gap-3.5 px-4 py-1.5 focus-inside hover:bg-control-hover"
      >
        <Link2 aria-hidden className="size-5 shrink-0 text-fg-muted" />
        <span className="grid min-w-0">
          <span className="truncate">
            {card.title || card.address.replace(/^https?:\/\//i, "")}
          </span>
          <span className={cn("truncate text-fg-muted", TYPE.small)}>
            {[
              // Without a title, the address already says it.
              ...(card.title ? [card.site] : []),
              from === me ? "You" : nameOf(from, chatId),
              `${dayName(at, now, timeZone)} ${clockTime(at, timeZone)}`,
            ].join(" · ")}
          </span>
        </span>
      </a>
      <button
        type="button"
        aria-label="Show in chat"
        onClick={() => showInChat(model, nav, chatId, messageId)}
        className="flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-control-hover"
      >
        <MessageSquare aria-hidden className="size-5" />
      </button>
    </li>
  );
}

/** The end of what's listed: the next ones load once it's in sight. */
function More({ what, onSeen }: { what: MediaKind; onSeen: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  const seen = useRef(false);
  useEffect(() => {
    const watch = new IntersectionObserver((all) => {
      if (seen.current || !all.some((one) => one.isIntersecting)) return;
      seen.current = true;
      onSeen();
    });
    watch.observe(end.current!);
    return () => watch.disconnect();
  }, [onSeen]);
  return (
    <div ref={end}>
      <StillLoading slow={false} what={`Loading more ${what}…`} />
    </div>
  );
}
