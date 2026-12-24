"use client";

import { FileText, Link2, MessageSquare } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import type { MessagesEvent } from "@/lib/messages/contract";
import {
  itemsOf,
  type FileItem,
  type LinkItem,
  type MediaItem,
  type MediaKind,
} from "@/lib/messages/media-items";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { PersonPhoto } from "../chat-photo";
import { useMessages, useModel, useNow } from "../context";
import { OpenFile, Photo } from "../files/in-chat";
import { Viewer } from "../files/viewer";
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
        <ul
          aria-label={KINDS.find((one) => one.kind === kind)!.label}
          className={cn(kind === "photos" && PHOTOS)}
        >
          {items.map((item) =>
            item.kind === "link" ? (
              <LinkRow
                key={`${item.messageId} ${item.card.address}`}
                chatId={chatId}
                item={item}
              />
            ) : kind === "photos" ? (
              <PhotoTile
                key={item.file.id}
                chatId={chatId}
                item={item}
                all={items}
              />
            ) : (
              <FileRow key={item.file.id} chatId={chatId} item={item} />
            ),
          )}
        </ul>
      )}
      {load === "done" && items.length === 0 && (
        <p className="px-7 py-6 text-center text-fg-muted">{`No ${kind} yet.`}</p>
      )}
      {load === "loading" && items.length === 0 && (
        <div role="status">
          <span className="sr-only">{`Loading ${kind}…`}</span>
          {kind === "photos" ? <SkeletonPhotos /> : <SkeletonRows />}
        </div>
      )}
      {load === "more" && (
        <More key={last} what={kind} onSeen={() => ask(last)} />
      )}
    </>
  );
}

const PHOTOS = "grid grid-cols-3 gap-[3px]";

const SkeletonPhotos = () => (
  <div aria-hidden className={PHOTOS}>
    {Array.from({ length: 6 }, (_, i) => (
      <span
        key={i}
        className="aspect-square animate-pulse bg-control-hover motion-reduce:animate-none"
      />
    ))}
  </div>
);

function PhotoTile({
  chatId,
  item,
  all,
}: {
  chatId: string;
  item: FileItem;
  all: readonly MediaItem[];
}) {
  const { nameOf, showSheet } = useMessages();
  const { file, from } = item;
  return (
    <li className="relative">
      <Photo
        chatId={chatId}
        file={file}
        label={`Photo from ${nameOf(from, chatId)}`}
        className="aspect-square w-full"
        onOpen={() => {
          const photos = all.filter((one) => one.kind === "file");
          showSheet({
            Whole: () => (
              <PhotosOpen
                chatId={chatId}
                photos={photos}
                first={photos.indexOf(item)}
              />
            ),
          });
        }}
      />
      <span className="pointer-events-none absolute top-1.5 right-1.5 rounded-full ring-2 ring-white">
        <PersonPhoto memberId={from} size="tile" />
      </span>
    </li>
  );
}

/** The listed photos full size. One whose message goes out of sight goes from here too. */
function PhotosOpen({
  chatId,
  photos,
  first,
}: {
  chatId: string;
  photos: readonly FileItem[];
  first: number;
}) {
  const { model, nav } = useMessages();
  const [left, setLeft] = useState<readonly MediaItem[]>(photos);
  useEffect(
    () =>
      model.onEvent((event) =>
        setLeft((some) => after(some, event, { chatId, kind: "photos" })),
      ),
    [model, chatId],
  );
  return (
    <Viewer
      chatId={chatId}
      photos={photos}
      first={first}
      isAway={({ messageId }) =>
        !left.some((item) => item.messageId === messageId)
      }
      onShowInChat={(messageId) => showInChat(model, nav, chatId, messageId)}
    />
  );
}

/** Who sent something and when, in a row of its own list. */
function useSentBy(chatId: string) {
  const { me, nameOf, timeZone } = useMessages();
  const now = useNow();
  return ({ from, at }: MediaItem) => [
    from === me ? "You" : nameOf(from, chatId),
    `${dayName(at, now, timeZone)} ${clockTime(at, timeZone)}`,
  ];
}

function LinkRow({ chatId, item }: { chatId: string; item: LinkItem }) {
  const sentBy = useSentBy(chatId);
  const { messageId, card } = item;
  return (
    <Row chatId={chatId} messageId={messageId}>
      <a
        href={card.address}
        target="_blank"
        rel="noopener noreferrer"
        className={cn("ph-no-capture", IN_ROW)}
      >
        <Link2 aria-hidden className="size-5 shrink-0 text-fg-muted" />
        <span className="grid min-w-0">
          <span className="truncate">
            {card.title || card.address.replace(/^https?:\/\//i, "")}
          </span>
          {/* The site is never cut: its end can be what gives a fake one away. */}
          <span className={cn("wrap-anywhere text-fg-muted", TYPE.small)}>
            {[card.site, ...sentBy(item)].join(" · ")}
          </span>
        </span>
      </a>
    </Row>
  );
}

function FileRow({ chatId, item }: { chatId: string; item: FileItem }) {
  const sentBy = useSentBy(chatId);
  const { messageId, file } = item;
  return (
    <Row chatId={chatId} messageId={messageId}>
      <OpenFile chatId={chatId} file={file} className={IN_ROW}>
        {(detail) => (
          <>
            <FileText aria-hidden className="size-5 shrink-0 text-fg-muted" />
            <span className="grid min-w-0">
              <span className="truncate">{file.name}</span>
              <span className={cn("truncate text-fg-muted", TYPE.small)}>
                {[detail, ...sentBy(item)].join(" · ")}
              </span>
            </span>
          </>
        )}
      </OpenFile>
    </Row>
  );
}

const IN_ROW =
  "flex min-h-14 min-w-0 flex-1 items-center gap-3.5 px-4 py-1.5 text-left focus-inside hover:bg-control-hover";

function Row({
  chatId,
  messageId,
  children,
}: {
  chatId: string;
  messageId: string;
  children: ReactNode;
}) {
  const { model, nav } = useMessages();
  return (
    <li className="flex items-center pr-2.5">
      {children}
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
