"use client";

import {
  Archive,
  Ban,
  BellOff,
  CircleAlert,
  Ellipsis,
  Pin,
  Search,
  Settings,
  SquarePen,
} from "lucide-react";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TYPE } from "@/components/ui/type";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { ChatPhoto, PersonPhoto } from "./chat-photo";
import {
  blockedOther,
  useHiddenInLines,
  useRowChat,
} from "./blocking/use-blocked";
import { useMessages, useModel, useNow, useParts, useTools } from "./context";
import { asSent, inOrder as chatsInOrder, type Only } from "./model";
import { inOrder, type RowSays } from "./part";
import { SaysOnline } from "./presence/online";
import { markAllRead } from "./arranging/model";
import { line, Words } from "./sheets";
import {
  CHAT_WIDTHS,
  ConnectionBand,
  CouldNotLoad,
  OpenedTooMany,
  Nothing,
  SkeletonChats,
  StillLoading,
  TextButton,
} from "./states";
import { SwipeRow } from "./swipe-row";
import { useStartChat } from "./use-start-chat";
import { chatName, isYourself, lastSays, listTime, messageSays } from "./words";

// The list of chats: a header, a search, filters once they help, and a row for
// each chat.

const iconButton =
  "flex size-11 shrink-0 items-center justify-center rounded-md text-fg-default hover:bg-control-hover lg:size-8 pointer-coarse:size-11";

export function ChatList({
  className,
  title,
}: {
  className?: string;
  /** The small window's, in place of the page's title and buttons. */
  title?: ReactNode;
}) {
  const { model, nav, findInNewMessage } = useMessages();
  const { load, only, many, archived, archivedUnread } = useModel(
    (state) => state.list,
  );
  /** Muted ones included, which the count on the menu leaves out. */
  const looksUntil = useModel((state) => state.looksUntil);
  const unread = useModel(({ chats }) =>
    Object.values(chats).some(
      ({ you }) => (you.unread > 0 || you.markedUnread) && !you.archived,
    ),
  );
  const [typed, setTyped] = useState("");
  const search = typed.trim();

  // Asks once the typing stops.
  useEffect(() => {
    if (model.state.list.search === search) return;
    const wait = setTimeout(() => model.show({ search }), 200);
    return () => clearTimeout(wait);
  }, [model, search]);

  const filters: { only: Only; label: string; count?: number }[] = [
    { only: undefined, label: "All" },
    { only: "unread", label: "Unread" },
    { only: "groups", label: "Groups" },
    ...(archived > 0 || only === "archived"
      ? [
          {
            only: "archived" as const,
            label: "Archived",
            count: archivedUnread,
          },
        ]
      : []),
  ];

  return (
    <section
      aria-labelledby={title ? undefined : "page-title"}
      className={cn(
        "@container flex min-w-0 flex-col bg-canvas",
        // On a phone turned sideways the rows alone would have no room to
        // scroll in, so all of it does.
        "[@media(max-height:499px)]:two-panes:overflow-y-auto [@media(max-height:499px)]:two-panes:overscroll-contain",
        className,
      )}
    >
      {title ?? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 pb-2.5">
          <h1
            id="page-title"
            tabIndex={-1}
            className="flex-1 text-xl leading-7 font-semibold lg:text-2xl lg:leading-8"
          >
            Messages
          </h1>
          <button
            type="button"
            aria-label="Message settings"
            onClick={() => nav.openSheet("settings")}
            className={iconButton}
          >
            <Settings aria-hidden className="size-5 lg:size-4" />
          </button>
          <Button
            aria-label="New message"
            onClick={() => findInNewMessage("")}
            className="max-md:size-11 max-md:px-0"
          >
            <SquarePen aria-hidden />
            <span className="max-md:hidden">New</span>
          </Button>
        </div>
      )}
      <div className="relative mx-4 mb-2.5 shrink-0">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-fg-muted"
        />
        <input
          type="search"
          aria-label="Search chats and people"
          placeholder="Search chats and people"
          autoComplete="off"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className="h-11 w-full min-w-0 rounded-full bg-control-hover pr-3 pl-10 text-base leading-6 text-ellipsis placeholder:text-fg-muted lg:h-9 lg:text-sm pointer-coarse:h-11"
        />
      </div>
      {(many || only || archived > 0) && !search && (
        <div
          role="group"
          aria-label="Show"
          className="flex shrink-0 flex-wrap gap-2 px-4 pb-2.5"
        >
          {filters.map((filter) => (
            <button
              key={filter.label}
              type="button"
              aria-pressed={only === filter.only}
              onClick={() => model.show({ only: filter.only })}
              className={cn(
                "relative min-h-9 rounded-full bg-control-hover px-3.5 font-semibold before:absolute before:inset-x-0 before:-inset-y-1 aria-pressed:bg-accent-muted aria-pressed:text-link",
                TYPE.small,
              )}
            >
              {filter.label}
              {Boolean(filter.count) && (
                <span className="ml-1.5 text-fg-muted tabular-nums">
                  {filter.count}
                  <span className="sr-only"> unread</span>
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {only === "unread" && !search && unread && (
        <div className="shrink-0 px-4 pb-1.5 text-right">
          <TextButton onClick={() => void markAllRead({ model })}>
            Mark all read
          </TextButton>
        </div>
      )}
      <ConnectionBand over="list" />
      <div className="min-h-0 flex-1 in-data-messages-window:overflow-y-auto in-data-messages-window:overscroll-contain two-panes:overflow-y-auto two-panes:overscroll-contain [@media(max-height:499px)]:two-panes:flex-none [@media(max-height:499px)]:two-panes:overflow-visible">
        {load === "loading" || load === "slow" ? (
          <>
            <SkeletonChats widths={CHAT_WIDTHS} />
            <StillLoading
              slow={load === "slow"}
              what="Loading your messages…"
            />
          </>
        ) : load === "failed" ? (
          (looksUntil !== null && <OpenedTooMany over="list" />) || (
            <CouldNotLoad what="your messages" onRetry={model.retryList} />
          )
        ) : (
          <Rows search={search} />
        )}
      </div>
    </section>
  );
}

function Rows({ search }: { search: string }) {
  const { model } = useMessages();
  const list = useModel((state) => state.list);
  const chats = useModel((state) => state.chats);
  // A list never moves under a finger: while it's pressed, and a moment after,
  // the rows stay in the order they were.
  const [held, setHeld] = useState<string[] | null>(null);
  const letGo = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(letGo.current), []);
  const release = () => {
    clearTimeout(letGo.current);
    letGo.current = setTimeout(() => setHeld(null), 600);
  };

  // Leaving a chat takes it off the list; being removed from one doesn't.
  const order = chatsInOrder([...list.ids], chats).filter((id) => {
    const { leftHow, archived, deleted } = chats[id]!.you;
    if (leftHow === "left" || deleted) return false;
    return list.search || archived === (list.only === "archived");
  });
  const shown = held ?? order;
  const answered = !list.asking && list.search === search;

  return (
    <>
      <ul
        onPointerDown={() => {
          clearTimeout(letGo.current);
          setHeld(order);
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={release}
      >
        {shown.map((id) => (
          <li key={id} className="group relative">
            <ChatRow chat={chats[id]!} />
          </li>
        ))}
      </ul>
      {list.more && <More key={list.ids.size} onSeen={model.loadMore} />}
      {search && (
        <OtherPeople
          search={search}
          hasChats={shown.length > 0}
          answered={answered}
        />
      )}
      {!search && answered && order.length === 0 && (
        <>
          {list.only === "unread" ? (
            <p className="px-7 py-11 text-center text-fg-muted">
              Nothing unread.
            </p>
          ) : list.only === "groups" ? (
            <p className="px-7 py-11 text-center text-fg-muted">
              {"You aren't in any groups."}
            </p>
          ) : list.only === "archived" ? (
            <p className="px-7 py-11 text-center text-fg-muted">
              Nothing archived.
            </p>
          ) : (
            !list.only && (
              <Nothing title="No messages yet.">
                Message anyone in the chapter, or start a group.
              </Nothing>
            )
          )}
        </>
      )}
    </>
  );
}

/** Two skeleton rows at the end, which load the next chats once they're in sight. */
function More({ onSeen }: { onSeen: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const watch = new IntersectionObserver((seen) => {
      if (seen.some((one) => one.isIntersecting)) onSeen();
    });
    watch.observe(end.current!);
    return () => watch.disconnect();
  }, [onSeen]);
  return (
    <div ref={end}>
      <SkeletonChats widths={[48, 36]} />
      <span role="status" className="sr-only">
        Loading more chats…
      </span>
    </div>
  );
}

/** What a row says besides its last message: an unsent one, or what's typed. */
function useOwnWords(chat: ChatView): RowSays | null {
  const { nav, me, says, nameOf } = useMessages();
  const parts = useParts();
  const tools = useTools();
  const draft = useModel((state) => state.drafts[chat.chatId]);
  const unsent = useModel((state) =>
    state.unsent.findLast(
      (one) => one.chatId === chat.chatId && one.state !== "sending",
    ),
  );
  // One without words says what it holds, as it will once it's sent.
  const unsentWords = unsent ? messageSays(asSent(unsent, me), says) : "";
  const own: { order: number; says: () => RowSays | null }[] = [
    {
      order: 30,
      says: () =>
        draft?.trim() && nav.view.chatId !== chat.chatId
          ? { lead: "Draft:", words: draft }
          : null,
    },
    {
      order: 40,
      says: () =>
        unsent?.state === "failed"
          ? { lead: "Not sent:", words: unsentWords, tone: "danger" }
          : null,
    },
    {
      order: 50,
      says: () =>
        unsent ? { words: `Waiting to send: ${unsentWords}` } : null,
    },
  ];
  const all = [...own, ...parts.flatMap(({ rowSays }) => rowSays ?? [])].sort(
    (a, b) => a.order - b.order,
  );
  for (const one of all) {
    const words = one.says({ chat, nameOf, ...tools });
    if (words) return words;
  }
  return null;
}

function ChatRow({ chat }: { chat: ChatView }) {
  const { nav, me, timeZone, nameOf, says, showSheet } = useMessages();
  const parts = useParts();
  const tools = useTools();
  const now = useNow();
  const own = useOwnWords(chat);
  const blocked = useModel((state) => blockedOther(state, chat) !== null);
  const hiddenInLines = useHiddenInLines();
  const row = useRowChat(chat);
  const { you } = chat;
  const current = nav.view.chatId === chat.chatId;
  const to = { chatId: chat.chatId, about: false };
  const isNew = !blocked && (you.unread > 0 || you.markedUnread);
  const actions = inOrder(parts.map((p) => p.rowActions?.({ chat, ...tools })));

  const openChoices = () =>
    showSheet({
      title: chatName(chat),
      body: <RowChoices chatId={chat.chatId} />,
    });

  function open(e: MouseEvent) {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    if (!current || nav.view.about) nav.go(to);
  }

  return (
    <>
      <SwipeRow actions={actions} onHold={openChoices}>
        <a
          href={nav.hrefOf(to)}
          draggable={false}
          onClick={open}
          aria-current={current ? "true" : undefined}
          data-chat={chat.chatId}
          className={cn(
            "flex items-center gap-3 px-4 py-2 focus-inside",
            current ? "bg-control-hover" : "hover:bg-canvas-subtle",
          )}
        >
          <ChatPhoto chat={chat} size="row" />
          <span className="grid min-w-0 flex-1 gap-0.5">
            {/* With large text the name has this line to itself. */}
            <span className="flex min-w-0 items-center gap-x-1.5 @max-[16rem]:flex-wrap">
              <span
                className={cn(
                  "truncate text-base leading-5.5 @max-[16rem]:basis-full",
                  isNew ? "font-semibold" : "font-medium",
                )}
              >
                {chatName(chat)}
              </span>
              {chat.kind === "direct" && !isYourself(chat) && (
                <SaysOnline memberId={chat.first[0]?.memberId} />
              )}{" "}
              <RowIcon icon={Pin} says="Pinned" on={you.pinnedAt !== null} />
              <RowIcon
                icon={BellOff}
                says="Muted"
                on={you.mutedUntil !== null}
              />
              <RowIcon icon={Ban} says="Blocked" on={blocked} />
              <RowIcon icon={Archive} says="Archived" on={you.archived} />{" "}
              {chat.last && (
                <span
                  className={cn(
                    "ml-auto shrink-0 pl-1 text-fg-muted tabular-nums @max-[16rem]:ml-0 @max-[16rem]:pl-0",
                    TYPE.small,
                  )}
                >
                  {listTime(chat.movedAt, now, timeZone)}
                </span>
              )}
            </span>{" "}
            <span className="flex min-w-0 items-center gap-1.5">
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  TYPE.body,
                  isNew ? "font-semibold text-fg-default" : "text-fg-muted",
                )}
              >
                {own ? (
                  <span
                    className={cn(
                      own.tone === "danger" && "font-semibold text-danger-fg",
                      own.tone === "strong" && "font-semibold text-fg-default",
                    )}
                  >
                    {own.tone === "danger" && (
                      <CircleAlert
                        aria-hidden
                        className="mr-1 inline size-3.5 align-[-2px]"
                      />
                    )}
                    {own.lead && (
                      <span className="font-semibold">{own.lead} </span>
                    )}
                    {own.words}
                  </span>
                ) : (
                  lastSays(
                    row,
                    me,
                    (id) => nameOf(id, chat.chatId),
                    says,
                    hiddenInLines,
                  )
                )}
              </span>{" "}
              {!blocked && <Unread chat={chat} />}
            </span>
          </span>
        </a>
      </SwipeRow>
      {/* A finger holds the row. This is for screen readers, and for a keyboard,
          where it shows once it has the focus. */}
      {actions.length > 0 && (
        <button
          type="button"
          aria-label={`Options for ${chatName(chat)}`}
          aria-haspopup="dialog"
          onClick={openChoices}
          className="sr-only border-border-default bg-canvas focus-visible:not-sr-only focus-visible:absolute focus-visible:top-1/2 focus-visible:right-3 focus-visible:flex focus-visible:size-8 focus-visible:-translate-y-1/2 focus-visible:items-center focus-visible:justify-center focus-visible:rounded-md focus-visible:border pointer-fine:hidden"
        >
          <Ellipsis aria-hidden className="size-4" />
        </button>
      )}
      {actions.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Options for ${chatName(chat)}`}
            className="absolute top-1/2 right-3 flex size-8 -translate-y-1/2 items-center justify-center rounded-md border border-border-default bg-canvas opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 pointer-coarse:hidden"
          >
            <Ellipsis aria-hidden className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {actions.map(({ label, icon: Icon, danger, choose }) => (
              <DropdownMenuItem
                key={label}
                onSelect={choose}
                className={cn(danger && "text-danger-fg [&_svg]:text-current")}
              >
                <Icon aria-hidden />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
}

/** A row's choices in a sheet, for phones and tablets. */
function RowChoices({ chatId }: { chatId: string }) {
  const { nav } = useMessages();
  const parts = useParts();
  const tools = useTools();
  const chat = useModel((state) => state.chats[chatId]);
  if (!chat) return null;
  return inOrder(parts.map((p) => p.rowActions?.({ chat, ...tools }))).map(
    ({ label, icon: Icon, danger, asks, choose }) => (
      <button
        key={label}
        type="button"
        onClick={() => {
          choose();
          if (!asks) nav.closeSheet();
        }}
        className={cn(line, danger && "text-danger-fg [&>svg]:text-current")}
      >
        <Icon aria-hidden />
        <Words label={label} />
      </button>
    ),
  );
}

function RowIcon({
  icon: Icon,
  says,
  on,
}: {
  icon: typeof Pin;
  says: string;
  on: boolean;
}) {
  if (!on) return null;
  return (
    <Fragment>
      <Icon aria-hidden className="size-3.5 shrink-0 text-fg-muted" />
      <span className="sr-only">{says}</span>{" "}
    </Fragment>
  );
}

function Unread({ chat: { you } }: { chat: ChatView }) {
  const muted = you.mutedUntil !== null;
  if (you.unread > 0) {
    return (
      <span
        className={cn(
          "flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-xs leading-none font-semibold text-white tabular-nums",
          muted ? "bg-fg-muted dark:bg-border-field" : "bg-accent-emphasis",
        )}
      >
        {you.unread > 99 ? "99+" : you.unread}
        <span className="sr-only"> unread</span>
      </span>
    );
  }
  if (!you.markedUnread) return null;
  return (
    <span
      className={cn(
        "mx-1 size-2.5 shrink-0 rounded-full",
        muted ? "bg-fg-muted" : "bg-accent-emphasis",
      )}
    >
      <span className="sr-only">Marked as unread</span>
    </span>
  );
}

/** Under a search's chats, the members it finds whom this member hasn't written to. */
function OtherPeople({
  search,
  hasChats,
  answered,
}: {
  search: string;
  hasChats: boolean;
  answered: boolean;
}) {
  const { people, me } = useMessages();
  const chats = useModel((state) => state.chats);
  const { start, starting } = useStartChat();
  const words = search.toLocaleLowerCase();
  const written = new Set(
    Object.values(chats)
      .filter((chat) => chat.kind === "direct")
      .map((chat) => chat.first[0]?.memberId),
  );
  const found = [...(people?.values() ?? [])]
    .filter(
      (person) =>
        person.id !== me &&
        !written.has(person.id) &&
        person.name.toLocaleLowerCase().includes(words),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  if (found.length === 0) {
    return answered && !hasChats ? (
      <p role="status" className="px-7 py-11 text-center text-fg-muted">
        {`No chats or people match "${search}".`}
      </p>
    ) : null;
  }
  return (
    <>
      <h2
        className={cn(
          "px-4 pt-3 pb-1.5 font-semibold text-fg-muted",
          TYPE.small,
        )}
      >
        People
      </h2>
      <ul>
        {found.map((person) => (
          <li key={person.id}>
            <button
              type="button"
              disabled={starting !== null}
              onClick={async () => {
                const failed = await start([person.id]);
                if (failed) toast.error(failed);
              }}
              className="flex w-full items-center gap-3 px-4 py-2 text-left focus-inside hover:bg-canvas-subtle"
            >
              <PersonPhoto memberId={person.id} size="row" />
              <span className="grid min-w-0 gap-0.5">
                <span className="truncate text-base leading-5.5 font-medium">
                  {person.name}
                </span>
                <span className={cn("truncate text-fg-muted", TYPE.body)}>
                  {person.detail}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
