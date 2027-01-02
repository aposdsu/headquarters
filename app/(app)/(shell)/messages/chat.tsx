"use client";

import {
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { now as clockNow } from "@/server/clock";
import { hasTwoPanes } from "../../_shell/side-column-room";
import { useHiddenInLines } from "./blocking/use-blocked";
import { ChatPhoto } from "./chat-photo";
import { RESTORING } from "./closed";
import { useMessages, useModel, useNow, useParts, useTools } from "./context";
import { Message } from "./message";
import { MessageBox } from "./message-box";
import type { Room, Unsent } from "./model";
import { readUpTo, rowsOf, type Row } from "./rows";
import {
  ConnectionBand,
  CouldNotLoad,
  OpenedTooMany,
  Nothing,
  SkeletonBubbles,
  StillLoading,
  TextButton,
} from "./states";
import {
  chatName,
  isYourself,
  clockTime,
  dayName,
  lineSays,
  people,
} from "./words";

// One chat: its header, its messages and the box to write in.

const NONE: readonly Unsent[] = [];
/** This close to the end counts as being there. */
const AT_END = 24;
/** Further up than this, the button that goes down shows. */
const FAR = 220;
/** Older messages load once the top is this close, and newer ones the end. */
const NEAR_TOP = 80;

const calm = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Whether what's on screen is really being looked at. */
const looking = () =>
  document.visibilityState === "visible" && document.hasFocus();

/** A message's row, by its id. */
const rowIn = (box: HTMLElement, id: string | null | undefined) =>
  id ? box.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`) : null;

export function Chat({
  chatId,
  open,
  times,
}: {
  chatId: string;
  /** False while a phone slides it away. */
  open: boolean;
  /** Every message's time shows, while the chat is swiped. */
  times: boolean;
}) {
  const { model, nav, parts } = useMessages();
  const room = useModel((state) => state.rooms[chatId]);
  const chat = useModel((state) => state.chats[chatId]);
  const looksUntil = useModel((state) => state.looksUntil);

  if (room?.load === "not-found") {
    return (
      <Nothing
        title="You can't open this chat."
        action={
          <Link
            href={nav.hrefOf({ chatId: null, about: false })}
            onClick={(e) => {
              e.preventDefault();
              nav.go({ chatId: null, about: false }, { replace: true });
            }}
            className={buttonClass()}
          >
            Go to Messages
          </Link>
        }
      >
        {"You may have left it or deleted it, or it's no longer there."}
      </Nothing>
    );
  }
  const load = room?.load ?? "loading";
  const cover =
    chat && parts.find((part) => part.covers?.sheet === nav.sheet)?.covers;
  const reached = open && !cover;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {cover && (
        <div className="absolute inset-0 z-10 flex flex-col">
          <cover.Show chat={chat} />
        </div>
      )}
      <div inert={Boolean(cover)} className="contents">
        <Header chat={chat} open={reached} />
        <ConnectionBand over="chat" />
        {load === "failed" ? (
          (looksUntil !== null && <OpenedTooMany over="chat" />) || (
            <CouldNotLoad
              what="this chat"
              onRetry={() => {
                model.reconnect();
                model.open(chatId);
              }}
            />
          )
        ) : load === "closed" ? (
          <Nothing title={RESTORING.title}>{RESTORING.next}</Nothing>
        ) : load !== "ready" || !chat || !room ? (
          <div className="flex-1">
            <SkeletonBubbles />
            <StillLoading slow={load === "slow"} what="Loading messages…" />
          </div>
        ) : (
          <Talk chat={chat} room={room} open={reached} times={times} />
        )}
      </div>
    </div>
  );
}

/** Back, then the chat's photo, name and a line about it, which open its page. */
function Header({ chat, open }: { chat: ChatView | undefined; open: boolean }) {
  const { nav, corner, people: everyone } = useMessages();
  const parts = useParts();
  const tools = useTools();
  const name = useRef<HTMLButtonElement>(null);
  const others = useModel(
    (state) =>
      Object.values(state.chats).filter(
        (one) =>
          one.chatId !== chat?.chatId &&
          (one.you.unread > 0 || one.you.markedUnread) &&
          one.you.mutedUntil === null &&
          !one.you.archived,
      ).length,
  );
  const there = Boolean(chat);
  useEffect(() => {
    // On a phone, the chat's name: the keyboard would cover the chat.
    if (open && there && !hasTwoPanes())
      name.current?.focus({ preventScroll: true });
  }, [open, there]);

  const line = chat
    ? [
        ...parts.map((part) => part.headerSays?.({ chat, ...tools })),
        isYourself(chat)
          ? "Message yourself"
          : chat.kind === "direct"
            ? everyone?.get(chat.first[0]?.memberId ?? "")?.detail
            : [
                people(chat.size),
                ...parts.map((part) => part.besidePeople?.({ chat, ...tools })),
              ]
                .filter(Boolean)
                .join(", "),
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  return (
    <div className="@container flex min-h-14 shrink-0 items-center gap-1 border-b border-border-default bg-canvas pr-2.5 pl-1 two-panes:pl-2.5">
      <button
        type="button"
        onClick={nav.up}
        aria-label={
          others > 0
            ? `Back, ${others} other ${others === 1 ? "chat" : "chats"} unread`
            : "Back"
        }
        className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded-full pr-1.5 hover:bg-control-hover two-panes:hidden"
      >
        <ChevronLeft aria-hidden className="size-6" />
        {others > 0 && (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-emphasis px-1.5 text-xs leading-none font-semibold text-white tabular-nums">
            {others > 99 ? "99+" : others}
          </span>
        )}
      </button>
      {chat && (
        <h2 className="min-w-0 flex-1">
          <button
            ref={name}
            type="button"
            onClick={() =>
              nav.view.about
                ? nav.up()
                : nav.go({ chatId: chat.chatId, about: true })
            }
            className="flex min-h-12 w-full min-w-0 items-center gap-2.5 rounded-lg px-1.5 text-left focus-inside hover:bg-control-hover"
          >
            {/* With large text its name takes the room. */}
            <span className="contents @max-[14rem]:hidden">
              <ChatPhoto chat={chat} size="header" />
            </span>
            <span className="grid min-w-0">
              <span className="truncate text-base leading-5 font-semibold">
                {chatName(chat)}
              </span>
              {line && (
                <span
                  className={cn(
                    "truncate font-normal text-fg-muted",
                    TYPE.small,
                  )}
                >
                  {line}
                </span>
              )}
            </span>
            <span className="sr-only">, about this chat</span>
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-fg-muted @max-[14rem]:hidden"
            />
          </button>
        </h2>
      )}
      {corner}
    </div>
  );
}

/** The messages, and the box under them. */
function Talk({
  chat,
  room,
  open,
  times,
}: {
  chat: ChatView;
  room: Room;
  open: boolean;
  times: boolean;
}) {
  const { model, me, timeZone, parts, nameOf } = useMessages();
  const { chatId } = chat;
  const now = useNow();
  const everyUnsent = useModel((state) => state.unsent);
  const unsent = everyUnsent.some((one) => one.chatId === chatId)
    ? everyUnsent.filter((one) => one.chatId === chatId)
    : NONE;
  const rows = rowsOf(room.items, unsent, {
    me,
    newFrom: room.newFrom,
    timeZone,
  });
  const names = room.people.map((person) => person.name);

  const box = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  /** Where the reader is, noted at each scroll and each time it's drawn. */
  const place = useRef<{
    placed: boolean;
    atEnd: boolean;
    row: HTMLElement | null;
    top: number;
    lastKey: string | undefined;
    /** Where the chat was last asked to go, once it's there. */
    turn: number;
  }>({
    placed: false,
    atEnd: true,
    row: null,
    top: 0,
    lastKey: undefined,
    turn: 0,
  });
  const readTo = useRef(0);
  const [far, setFar] = useState(false);
  /** The messages that came while the reader was further up. */
  const [arrived, setArrived] = useState<readonly string[]>([]);
  const [day, setDay] = useState<string | null>(null);
  const [tapped, setTapped] = useState<string | null>(null);

  /** Notes the first row in sight, so it can stay where it is. */
  const note = useCallback(() => {
    const el = box.current;
    if (!el || !log.current) return;
    const edge = el.getBoundingClientRect().top;
    const all = log.current.children;
    let [from, to] = [0, all.length - 1];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (all[middle]!.getBoundingClientRect().bottom > edge) to = middle;
      else from = middle + 1;
    }
    // Days, the New line and the top line come and go as messages load, so only
    // a message or a gray line can hold a place.
    let row = all[from] as HTMLElement | null;
    while (row && !row.dataset.row)
      row = row.nextElementSibling as HTMLElement | null;
    const now = place.current;
    now.atEnd =
      model.state.rooms[chatId]?.newer === "none" &&
      el.scrollHeight - el.scrollTop - el.clientHeight < AT_END;
    now.row = row;
    now.top = row ? row.getBoundingClientRect().top - edge : 0;
  }, [model, chatId]);

  const toEnd = () => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  /** Marks what has been on screen as read, while someone is really looking. */
  const read = useCallback(() => {
    const el = box.current;
    if (!el || !open || !looking()) return;
    const chat = model.state.chats[chatId];
    const { unread = 0, markedUnread = false } = chat?.you ?? {};
    readTo.current = readUpTo(chat, readTo.current);
    if (!unread && !markedUnread) return;
    // The last row whose end is in sight.
    const edge = el.getBoundingClientRect().bottom + AT_END;
    const all = log.current!.children;
    let [from, to] = [0, all.length];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (all[middle]!.getBoundingClientRect().bottom <= edge)
        from = middle + 1;
      else to = middle;
    }
    const { items } = model.state.rooms[chatId]!;
    let seen;
    // Days and unsent messages aren't the service's to mark.
    for (let i = from - 1; i >= 0 && !seen; i--) {
      const { row } = (all[i] as HTMLElement).dataset;
      seen = row && items.findLast((item) => item.id === row);
    }
    if (!seen || (seen.n <= readTo.current && !markedUnread)) return;
    readTo.current = Math.max(readTo.current, seen.n);
    model.read(chatId, seen.id);
  }, [model, chatId, open]);

  const { goesTo } = room;
  const lastKey = rows.at(-1)?.key;
  const lastIsMine = unsent.length > 0;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const at = place.current;
    const goes = !at.placed || at.turn !== goesTo.turn;
    const target = goes ? rowIn(el, goesTo.id) : null;
    if (target) {
      // Loaded just now, it's a jump; otherwise the way there is seen.
      const near = at.placed && at.row?.isConnected;
      target.scrollIntoView({
        block: "center",
        behavior: near && !calm() ? "smooth" : "auto",
      });
      // The quote or the bar that led here may leave the page.
      target.focus({ preventScroll: true });
      at.placed = true;
    } else if (goes) {
      // At the first new message, or at the end when nothing is.
      at.placed = true;
      toEnd();
      const line = el.querySelector<HTMLElement>("[data-new-line]");
      if (line) {
        const top =
          line.getBoundingClientRect().top - el.getBoundingClientRect().top;
        if (top < 44) el.scrollTop += top - 44;
      }
    } else if (at.atEnd || (lastIsMine && lastKey !== at.lastKey)) {
      toEnd();
    } else if (at.row?.isConnected) {
      // What was put in above moved it down by this much.
      const top =
        at.row.getBoundingClientRect().top - el.getBoundingClientRect().top;
      // Setting it at all would stop one that's on its way somewhere.
      if (top !== at.top) el.scrollTop += top - at.top;
    }
    at.lastKey = lastKey;
    at.turn = goesTo.turn;
    note();
    // It may still be on its way there from the end.
    if (target) at.atEnd = false;
  }, [room, goesTo, unsent, lastKey, lastIsMine, note]);

  useEffect(() => {
    read();
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, [read, room]);

  // The box growing, or the keyboard opening, moves the chat up with it.
  useEffect(() => {
    const el = box.current!;
    const sizes = new ResizeObserver(() => {
      if (place.current.atEnd) toEnd();
    });
    sizes.observe(el);
    sizes.observe(log.current!);
    // What comes after the messages, such as someone typing.
    sizes.observe(log.current!.nextElementSibling!);
    return () => sizes.disconnect();
  }, []);

  useEffect(
    () =>
      model.onEvent((event) => {
        if (event.type !== "message" || event.item.chatId !== chatId) return;
        const { item } = event;
        if (item.kind !== "message" || item.from === me || item.hidden) return;
        if (place.current.atEnd && open && looking()) return;
        model.markNew(chatId, item.id);
        if (!place.current.atEnd) setArrived((some) => [...some, item.id]);
      }),
    [model, chatId, me, open],
  );

  const hideDay = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(hideDay.current), []);

  function scrolled() {
    const el = box.current!;
    note();
    const left = el.scrollHeight - el.scrollTop - el.clientHeight;
    setFar(left > FAR);
    if (place.current.atEnd) setArrived([]);
    // A failure waits for "Try again".
    if (el.scrollTop < NEAR_TOP && room.older === "more")
      void model.loadOlder(chatId);
    if (left < NEAR_TOP && room.newer === "more") void model.loadNewer(chatId);
    read();
    // The day of what's in sight floats at the top for a moment, except over the
    // chat's own first line, which may ask to try again.
    const id = place.current.row?.dataset.at;
    const atTop =
      log.current!.firstElementChild!.getBoundingClientRect().bottom >
      el.getBoundingClientRect().top;
    if (atTop) setDay(null);
    else if (left > FAR && id) {
      setDay(dayName(Number(id), clockNow().getTime(), timeZone));
      clearTimeout(hideDay.current);
      hideDay.current = setTimeout(() => setDay(null), 1200);
    }
  }

  function goDown() {
    const el = box.current!;
    const behavior = calm() ? "auto" : "smooth";
    const row = rowIn(el, arrived[0]);
    setArrived([]);
    model.goToNewest(chatId);
    // It goes there by itself once they're loaded.
    if (room.newer !== "none") return;
    if (row) row.scrollIntoView({ block: "center", behavior });
    else el.scrollTo({ top: el.scrollHeight, behavior });
  }

  return (
    <>
      {parts.map(
        ({ UnderHeader }, i) =>
          UnderHeader && <UnderHeader key={i} chat={chat} />,
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={box}
          onScroll={scrolled}
          // Reached by keyboard, so it can be scrolled with the arrow keys.
          tabIndex={0}
          role="group"
          aria-label="Messages in this chat"
          className="min-h-0 flex-1 touch-pan-y touch-pinch-zoom overflow-x-clip overflow-y-auto overscroll-contain pb-2.5 focus-inside [overflow-anchor:none]"
        >
          <div ref={log} role="log" aria-label={`Chat with ${chatName(chat)}`}>
            <Top chat={chat} room={room} />
            {rows.map((row) => (
              <RowView
                key={row.key}
                row={row}
                chat={chat}
                names={names}
                now={now}
                nameOf={(id) => (id === me ? "you" : nameOf(id, chatId))}
                timeZone={timeZone}
                tapped={tapped}
                onTap={(id) => setTapped((was) => (was === id ? null : id))}
                times={times}
                wentTo={goesTo.id === row.key}
              />
            ))}
            <Bottom chat={chat} room={room} />
          </div>
          <div aria-live="off">
            {parts.map(
              ({ AfterMessages }, i) =>
                AfterMessages && <AfterMessages key={i} chat={chat} />,
            )}
          </div>
        </div>
        {day && (
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-full border border-border-default bg-canvas px-3 py-0.5 font-semibold whitespace-nowrap text-fg-muted",
              TYPE.small,
            )}
          >
            {day}
          </span>
        )}
        {parts.map(
          ({ OverMessages }, i) =>
            OverMessages && <OverMessages key={i} chat={chat} />,
        )}
        {(far || arrived.length > 0 || room.newer !== "none") && (
          <button
            type="button"
            onClick={goDown}
            aria-label={
              arrived.length === 0 ? "Go to the newest message" : undefined
            }
            className={cn(
              "absolute right-3.5 bottom-2.5 flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full border border-border-default bg-canvas px-2.5 font-semibold shadow-overlay hover:bg-control-hover",
              TYPE.body,
            )}
          >
            <ArrowDown aria-hidden className="size-4.5" />
            {arrived.length > 0 &&
              `${arrived.length} new ${arrived.length === 1 ? "message" : "messages"}`}
          </button>
        )}
      </div>
      <MessageBox key={chatId} chat={chat} open={open} />
    </>
  );
}

const middle = "px-6 text-center text-fg-muted";

/** The top of a chat: who can read it, or that more is coming. */
function Top({ chat, room }: { chat: ChatView; room: Room }) {
  const { model } = useMessages();
  if (room.older === "failed") {
    return (
      <p role="alert" className={cn(middle, "pt-3", TYPE.small)}>
        {"Couldn't load older messages. "}
        <TextButton onClick={() => void model.loadOlder(chat.chatId)}>
          Try again
        </TextButton>
      </p>
    );
  }
  if (room.older !== "none") {
    return <LoadingMore>Loading older messages…</LoadingMore>;
  }
  return (
    <p className={cn(middle, "pt-3", TYPE.small)}>
      {room.hidden
        ? "Messages from before you were added are hidden."
        : `${
            isYourself(chat)
              ? "Only you can read this."
              : chat.kind === "direct"
                ? "Only the two of you can read this."
                : "Only the people in this group can read it."
          } Messages are deleted after 12 months.`}
    </p>
  );
}

/** The end of what's loaded, while the chat goes on after it. */
function Bottom({ chat, room }: { chat: ChatView; room: Room }) {
  const { model } = useMessages();
  if (room.newer === "none") return null;
  return room.newer === "failed" ? (
    <p role="alert" className={cn(middle, "pt-3", TYPE.small)}>
      {"Couldn't load newer messages. "}
      <TextButton onClick={() => void model.loadNewer(chat.chatId)}>
        Try again
      </TextButton>
    </p>
  ) : (
    <LoadingMore>Loading newer messages…</LoadingMore>
  );
}

function LoadingMore({ children }: { children: string }) {
  return (
    <p
      role="status"
      className={cn(
        middle,
        "flex items-center justify-center gap-2 pt-3",
        TYPE.small,
      )}
    >
      <LoaderCircle
        aria-hidden
        className="size-3.5 animate-spin [animation-duration:0.8s] motion-reduce:animate-none"
      />
      {children}
    </p>
  );
}

function RowView({
  row,
  chat,
  names,
  now,
  nameOf,
  timeZone,
  tapped,
  onTap,
  times,
  wentTo,
}: {
  row: Row;
  chat: ChatView;
  names: readonly string[];
  now: number;
  nameOf: (memberId: string) => string;
  timeZone: string;
  tapped: string | null;
  onTap: (id: string) => void;
  times: boolean;
  wentTo: boolean;
}) {
  const hiddenInLines = useHiddenInLines();
  switch (row.kind) {
    case "day":
      return (
        <p
          data-at={row.at}
          className={cn(middle, "pt-3.5 pb-1 font-semibold", TYPE.small)}
        >
          {`${dayName(row.at, now, timeZone)} ${clockTime(row.at, timeZone)}`}
        </p>
      );
    case "new":
      return (
        <p
          data-new-line=""
          className={cn(
            "mx-4 mt-2.5 flex items-center gap-2.5 font-semibold text-link before:h-px before:flex-1 before:bg-accent-emphasis after:h-px after:flex-1 after:bg-accent-emphasis",
            TYPE.small,
          )}
        >
          New
        </p>
      );
    case "line":
      return (
        <p
          data-row={row.key}
          data-at={row.item.at}
          className={cn(middle, "pt-2.5 pb-1 wrap-anywhere", TYPE.small)}
        >
          {lineSays(row.item.line, nameOf, hiddenInLines)}
        </p>
      );
    case "said":
      return (
        <Message
          chat={chat}
          names={names}
          row={row}
          tapped={tapped === row.key}
          onTap={onTap}
          times={times}
          wentTo={wentTo}
        />
      );
  }
}
