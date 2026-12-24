"use client";

import { Maximize2, SquarePen, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, type ComponentProps } from "react";
import { toast } from "sonner";
import { DialogsInside } from "@/components/ui/dialog";
import type { WindowView } from "@/lib/messages/window";
import { cn } from "@/lib/utils";
import type { AskedFor, MessagesBarSetup } from "../../../_shell/messages-bar";
import { AboutChat } from "../about";
import { Chat } from "../chat";
import { useMessages, useModel } from "../context";
import { EventsOffered } from "../event-cards/offered";
import { ChatList } from "../list";
import { liveService } from "../live-service";
import { MessagesScreens } from "../messages";
import { useStartChat } from "../use-start-chat";
import { useWindowNav } from "./use-window-nav";

// What's in the small window: the page's own list, chat and chat's page, one at
// a time.

export type MessagesWindowProps = MessagesBarSetup & {
  /** The box it's in, which its sheets open in too. */
  frame: HTMLElement;
  view: WindowView;
  onView: (view: WindowView) => void;
  onClose: () => void;
  /** Who to open the chat with. */
  askedFor: AskedFor | null;
  onAnswered: () => void;
};

export function MessagesWindow({
  me,
  live,
  managesChats,
  events,
  timeZone,
  frame,
  view,
  onView,
  onClose,
  askedFor,
  onAnswered,
}: MessagesWindowProps) {
  const nav = useWindowNav(view, onView);
  const load = useCallback(
    async () =>
      live
        ? liveService(me, managesChats)
        : (await import("../stand-in-service")).loadMadeUp(),
    [live, me, managesChats],
  );
  const mayTakeFocus = useInUse(frame);
  return (
    <DialogsInside value={frame}>
      <EventsOffered on={events} />
      <MessagesScreens
        load={load}
        timeZone={timeZone}
        nav={nav}
        corner={<Corner onClose={onClose} />}
        mayTakeFocus={mayTakeFocus}
      >
        <Panes />
        <StartWith askedFor={askedFor} onAnswered={onAnswered} frame={frame} />
      </MessagesScreens>
    </DialogsInside>
  );
}

const OWN_LAYER = "[role=dialog], [role=menu], [role=listbox]";

/**
 * Whether the member is in the window, and not on the page behind it. What was
 * in focus can go with the screen it was on, so the last place they were counts.
 */
function useInUse(frame: HTMLElement): () => boolean {
  const inUse = useRef(false);
  useEffect(() => {
    inUse.current = frame.contains(document.activeElement);
    const moved = ({ target }: Event) => {
      if (!(target instanceof Element)) return;
      if (frame.contains(target)) inUse.current = true;
      // The window's menus are drawn over the page.
      else if (!target.closest(OWN_LAYER)) inUse.current = false;
    };
    document.addEventListener("focusin", moved);
    document.addEventListener("pointerdown", moved);
    return () => {
      document.removeEventListener("focusin", moved);
      document.removeEventListener("pointerdown", moved);
    };
  }, [frame]);
  return useCallback(() => inUse.current, []);
}

const pane = "absolute inset-0 flex min-h-0 min-w-0 flex-col bg-canvas";

/** One at a time. What's under it keeps its size, and so its place. */
function Panes() {
  const { nav, mayTakeFocus, corner } = useMessages();
  const { chatId, about } = nav.view;
  /** A chat that can't be opened has no top row to hold the window's buttons. */
  const isMissing = useModel(
    ({ rooms }) => chatId !== null && rooms[chatId]?.load === "not-found",
  );
  const list = useRef<HTMLDivElement>(null);
  const chat = useRef<HTMLElement>(null);
  const left = useRef<string | null>(null);

  useEffect(() => {
    const was = left.current;
    left.current = chatId;
    // The chat's page puts the focus on its own Back.
    if (!mayTakeFocus() || about) return;
    if (chatId) {
      if (chat.current?.contains(document.activeElement)) return;
      const box = chat.current?.querySelector("textarea");
      (box ?? chat.current)?.focus({ preventScroll: true });
    } else if (was) {
      const row = list.current?.querySelector<HTMLElement>(
        `[data-chat="${CSS.escape(was)}"]`,
      );
      const title = list.current?.querySelector("h2");
      (row ?? title)?.focus({ preventScroll: true });
    }
  }, [chatId, about, mayTakeFocus]);

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={list} className={cn(pane, chatId && "invisible")}>
        <ChatList className="min-h-0 flex-1" title={<Title />} />
      </div>
      {chatId && (
        <section
          ref={chat}
          aria-label="Chat"
          tabIndex={-1}
          className={cn(pane, "outline-none", about && "invisible")}
        >
          {isMissing && <div className="flex p-2.5">{corner}</div>}
          <Chat key={chatId} chatId={chatId} open times={false} />
        </section>
      )}
      {chatId && about && (
        <section aria-label="About this chat" className={pane}>
          <AboutChat key={chatId} chatId={chatId} open />
        </section>
      )}
    </div>
  );
}

function IconButton(props: ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className="flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-control-hover pointer-coarse:size-11 [&>svg]:size-4.5"
    />
  );
}

function Title() {
  const { findInNewMessage, corner } = useMessages();
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 pt-2.5 pr-2 pb-2 pl-4">
      <h2 tabIndex={-1} className="flex-1 text-lg leading-6 font-semibold">
        Messages
      </h2>
      <IconButton
        aria-label="New message"
        aria-haspopup="dialog"
        onClick={() => findInNewMessage("")}
      >
        <SquarePen aria-hidden />
      </IconButton>
      {corner}
    </div>
  );
}

function Corner({ onClose }: { onClose: () => void }) {
  const { nav } = useMessages();
  const router = useRouter();
  const { chatId } = nav.view;
  return (
    <span className="ml-auto flex shrink-0 gap-1">
      <IconButton
        aria-label="Open in Messages"
        onClick={() => router.push(nav.hrefOf({ chatId, about: false }))}
      >
        <Maximize2 aria-hidden />
      </IconButton>
      <IconButton aria-label="Close" onClick={onClose}>
        <X aria-hidden />
      </IconButton>
    </span>
  );
}

/** "Message" was pressed on someone's profile. */
function StartWith({
  askedFor,
  onAnswered,
  frame,
}: Pick<MessagesWindowProps, "askedFor" | "onAnswered" | "frame">) {
  const { service, mayTakeFocus } = useMessages();
  const { start } = useStartChat();
  const done = useRef<AskedFor | null>(null);
  useEffect(() => {
    if (!askedFor || !service || done.current === askedFor) return;
    done.current = askedFor;
    onAnswered();
    void start([askedFor.memberId]).then((failed) => {
      if (failed) toast.error(failed);
      // It may have been the chat on screen already.
      else if (mayTakeFocus()) frame.querySelector("textarea")?.focus();
    });
  });
  return null;
}
