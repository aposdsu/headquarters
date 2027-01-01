"use client";

import { ChevronLeft, User, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { TYPE } from "@/components/ui/type";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { ChatPhoto } from "./chat-photo";
import { useMessages, useModel, useNow, useParts, useTools } from "./context";
import { SaysOnline } from "./presence/online";
import { ViewEvent } from "./event-cards/settings";
import { inOrder, type ScreenPart, type Tools } from "./part";
import { chatName, isYourself, people, untilTime } from "./words";

// A chat's page: who it's with and, from the parts, what can be done with it.

const action =
  "group flex w-21 flex-col items-center gap-1.5 text-center focus-visible:outline-offset-4";
const round =
  "flex size-13 items-center justify-center rounded-full bg-control-hover group-hover:bg-avatar-bg";

export function AboutChat({ chatId, open }: { chatId: string; open: boolean }) {
  const {
    nav,
    people: everyone,
    timeZone,
    corner,
    mayTakeFocus,
  } = useMessages();
  const parts = useParts();
  const tools = useTools();
  const chat = useModel((state) => state.chats[chatId]);
  const [tab, setTab] = useState<string | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open && mayTakeFocus()) back.current?.focus({ preventScroll: true });
  }, [open, mayTakeFocus]);
  const now = useNow();
  if (!chat) return null;

  const yourself = isYourself(chat);
  const [other] = chat.kind === "direct" && !yourself ? chat.first : [];
  const actions = inOrder(
    parts.map((p) => p.pageActions?.({ chat, ...tools })),
  );
  const tabs = tabsOf(chat, parts, tools);
  const current = tabs.find((one) => one.name === tab) ?? tabs[0];
  const { mutedUntil } = chat.you;
  return (
    <>
      <div className="flex min-h-14 shrink-0 items-center px-1.5">
        <button
          ref={back}
          type="button"
          onClick={nav.up}
          className="flex size-11 items-center justify-center rounded-full hover:bg-control-hover"
        >
          <ChevronLeft aria-hidden className="size-6 two-panes:hidden" />
          <X aria-hidden className="hidden size-5 two-panes:block" />
          <span className="sr-only two-panes:hidden">Back</span>
          <span className="sr-only one-pane:hidden">Close</span>
        </button>
        {corner}
      </div>
      <div className="min-h-0 flex-1 touch-pan-y touch-pinch-zoom overflow-y-auto overscroll-contain pb-6">
        <div className="flex flex-col items-center px-5 pb-1.5 text-center">
          <ChatPhoto chat={chat} size="page" />
          <h2 className="mt-2.5 text-2xl leading-8 font-semibold wrap-anywhere">
            {chatName(chat)}
          </h2>
          <SaysOnline memberId={other?.memberId} />
          <p className="text-fg-muted">
            {yourself
              ? "Message yourself"
              : other
                ? everyone?.get(other.memberId)?.detail
                : people(chat.size)}
          </p>
          {chat.description && (
            <p className="mt-1.5 max-w-[34ch]">{chat.description}</p>
          )}
          {mutedUntil !== null && (
            <p className="text-fg-muted">
              {mutedUntil === "for-good"
                ? "Muted"
                : `Muted until ${untilTime(mutedUntil, now, timeZone)}`}
            </p>
          )}
        </div>
        {chat.event && <ViewEvent event={chat.event} />}
        <div className="flex flex-wrap justify-center gap-3 px-4 py-3.5">
          {actions.map(({ label, icon: Icon, choose }) => (
            <button
              key={label}
              type="button"
              onClick={choose}
              className={cn(action, TYPE.small)}
            >
              <span className={round}>
                <Icon aria-hidden className="size-5.5" />
              </span>
              {label}
            </button>
          ))}
          {other && !other.gone && (
            <Link
              href={`/members/${other.memberId}`}
              className={cn(action, TYPE.small)}
            >
              <span className={round}>
                <User aria-hidden className="size-5.5" />
              </span>
              Profile
            </Link>
          )}
        </div>
        {tabs.length > 1 && (
          <UnderlineTabs
            label="About this chat"
            tabs={tabs.map(({ name }) => ({ value: name, label: name }))}
            value={current!.name}
            onChange={setTab}
            className="px-4"
          />
        )}
        {current?.shows.map((Show, i) => (
          <Show key={i} chat={chat} />
        ))}
      </div>
    </>
  );
}

type Shown = NonNullable<ScreenPart["pageTabs"]>[number]["Show"];

/** The page's tabs, where parts that name the same one share it. */
function tabsOf(
  chat: ChatView,
  parts: ReturnType<typeof useMessages>["parts"],
  tools: Tools,
): { name: string; shows: Shown[] }[] {
  const tabs: { name: string; shows: Shown[] }[] = [];
  for (const one of inOrder(parts.map((part) => part.pageTabs))) {
    if (one.has && !one.has(chat, tools)) continue;
    const there = tabs.find((tab) => tab.name === one.name);
    if (there) there.shows.push(one.Show);
    else tabs.push({ name: one.name, shows: [one.Show] });
  }
  return tabs;
}
