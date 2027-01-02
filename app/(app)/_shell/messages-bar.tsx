"use client";

import { ChevronUp, MessageSquare } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { toast } from "sonner";
import { Counter } from "@/components/ui/label";
import {
  CLOSED_WINDOW,
  createWindowState,
  forgetWindow,
  stepBack,
  type WindowState,
  type WindowView,
} from "@/lib/messages/window";
import { DESKTOP, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import type { MessagesWindowProps } from "../(shell)/messages/_window/window";
import { countWords, useMessagesCount, withCount } from "./messages-count";

// The Messages bar at the bottom right of every page on a computer, and the
// frame of the small window that takes its place. The window's own code loads
// the first time it's opened.

/** What the window needs to know that the page already does. */
export type MessagesBarSetup = {
  me: string;
  /** False on a copy of HQ with no messages service, which shows made-up chats. */
  live: boolean;
  /** Whether they hold "Manage chapter chats". */
  managesChats: boolean;
  /** Whether they can share events. */
  events: boolean;
  timeZone: string;
};

/** Someone "Message" was pressed for: a new object for each press. */
export type AskedFor = { memberId: string };

type Shared = {
  setup: MessagesBarSetup;
  kept: ReturnType<typeof createWindowState>;
  askedFor: AskedFor | null;
  askFor: (asked: AskedFor | null) => void;
};

/**
 * Every page is inside it, so it holds nothing that differs between the server
 * and the browser, such as the screen's width or whether the window is open.
 * If it changed as the page starts, React would throw away the parts of the
 * page still arriving and draw them again. `useBar` reads those where they're
 * needed instead.
 */
const Context = createContext<Shared | null>(null);

export const useOnMessages = () =>
  /^\/messages(\/|$)/.test(usePathname() ?? "");

/** The Events page, where the calendar fills the window to its bottom. */
const useOnEvents = () => /^\/events\/?$/.test(usePathname() ?? "");

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function MessagesBarProvider({
  setup,
  children,
}: {
  /** None for a member without Messages, or who turned the bar off. */
  setup: MessagesBarSetup | undefined;
  children: ReactNode;
}) {
  const me = setup?.me ?? "";
  const kept = useMemo(() => createWindowState(me, storage), [me]);
  const [askedFor, askFor] = useState<AskedFor | null>(null);
  // Turned off with the window open, it stays closed once it's turned on again.
  const isOff = !setup;
  useEffect(() => {
    const from = isOff ? storage() : null;
    if (from) forgetWindow(from);
  }, [isOff]);
  const shared = useMemo(
    () => (setup ? { setup, kept, askedFor, askFor } : null),
    [setup, kept, askedFor],
  );
  return <Context value={shared}>{children}</Context>;
}

type Bar = Omit<Shared, "kept"> & {
  /** This page has the bar or the window. */
  isHere: boolean;
  /** The closed bar is a button in the sidebar here, not at the bottom. */
  isOnEvents: boolean;
  isWide: boolean;
  state: WindowState;
  change: (change: Partial<WindowState>) => void;
};

const never = () => () => {};
const closedWindow = () => CLOSED_WINDOW;

/** The bar as it is now; null for a member without it. */
function useBar(): Bar | null {
  const shared = use(Context);
  const isWide = useMedia(DESKTOP);
  const onMessages = useOnMessages();
  const isOnEvents = useOnEvents();
  const state = useSyncExternalStore(
    shared?.kept.subscribe ?? never,
    shared?.kept.get ?? closedWindow,
    closedWindow,
  );
  if (!shared) return null;
  const { kept, ...rest } = shared;
  return {
    ...rest,
    isHere: !onMessages,
    isOnEvents,
    isWide,
    state,
    change: kept.change,
  };
}

/** Whether the window is open on this page. */
export function useMessagesWindowShown(): boolean {
  const bar = useBar();
  return Boolean(bar?.isHere && bar.isWide && bar.state.open);
}

/** Opens the chat with a member in the window; null where there's no window. */
export function useOpenChatWith(): ((memberId: string) => void) | null {
  const bar = useBar();
  if (!bar?.isHere || !bar.isWide) return null;
  return (memberId) => {
    bar.askFor({ memberId });
    bar.change({ open: true });
  };
}

/**
 * With the page's own padding, 64px under its last row, so the bar never hides
 * it. Events keeps none: its closed bar is a button in the sidebar.
 */
export function MessagesBarRoom() {
  const bar = useBar();
  return bar?.isHere && !bar.isOnEvents ? (
    <div
      aria-hidden
      data-messages-bar-room=""
      className="hidden h-12 shrink-0 lg:block"
    />
  ) : null;
}

// The first class keeps it in place while a menu or dialog stops the page
// scrolling.
const corner =
  "width-before-scroll-bar fixed right-6 bottom-0 z-30 hidden rounded-t-lg border border-b-0 border-border-default text-sm leading-5 shadow-overlay lg:flex noscript:hidden! print:hidden!";

/**
 * What the sidebar's Messages button needs on Events, where the closed bar
 * would cover the calendar; null on every other page and where there's no bar.
 */
export function useMessagesButton(): {
  open: () => void;
  count: number | null;
} | null {
  const bar = useBar();
  const count = useMessagesCount();
  if (!bar?.isHere || !bar.isOnEvents || !bar.isWide) return null;
  return { open: () => bar.change({ open: true }), count };
}

export function MessagesBar() {
  const bar = useBar();
  const count = useMessagesCount();
  const button = useRef<HTMLButtonElement>(null);
  /** The bar was pressed, so the focus goes in; the window was closed, so it comes back. */
  const pressedRef = useRef(false);
  const closed = useRef(false);
  const isShown = useMessagesWindowShown();

  useEffect(() => {
    if (isShown || !closed.current) return;
    closed.current = false;
    button.current?.focus({ preventScroll: true });
  }, [isShown]);

  if (!bar?.isHere) return null;
  if (!isShown && bar.isOnEvents) return null;
  if (isShown) {
    return (
      <Frame
        bar={bar}
        pressedRef={pressedRef}
        onClose={() => {
          closed.current = true;
          bar.change({ open: false });
        }}
      />
    );
  }
  return (
    <button
      ref={button}
      type="button"
      data-messages-corner="bar"
      aria-expanded={false}
      aria-label={withCount("Messages", count)}
      onClick={() => {
        pressedRef.current = true;
        bar.change({ open: true });
      }}
      className={cn(
        corner,
        "h-10 w-72 items-center gap-2.5 bg-canvas-subtle px-3.5 focus-inside hover:bg-control-hover",
      )}
    >
      <MessageSquare aria-hidden className="size-4 shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1 truncate text-left font-semibold">
        Messages
      </span>
      {Boolean(count) && <Counter>{countWords(count!)}</Counter>}
      <ChevronUp aria-hidden className="size-4 shrink-0 text-fg-muted" />
    </button>
  );
}

type Window = ComponentType<MessagesWindowProps>;
let loaded: Window | null = null;

/** The window's box, which is there while its code loads. */
function Frame({
  bar,
  pressedRef,
  onClose,
}: {
  bar: Bar;
  pressedRef: RefObject<boolean>;
  onClose: () => void;
}) {
  const { setup, state, change, askedFor, askFor } = bar;
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const [content, setContent] = useState<{ Window: Window } | null>(
    loaded && { Window: loaded },
  );

  useEffect(() => {
    if (!frame || (!pressedRef.current && !askedFor)) return;
    pressedRef.current = false;
    frame.focus({ preventScroll: true });
  }, [frame, pressedRef, askedFor]);

  useEffect(() => {
    if (loaded) return;
    let here = true;
    import("../(shell)/messages/_window/window").then(
      ({ MessagesWindow }) => {
        loaded = MessagesWindow;
        if (here) setContent({ Window: MessagesWindow });
      },
      () => {
        if (!here) return;
        // The next press tries again.
        change({ open: false });
        toast.error(
          "Couldn't load your messages. Check your connection and try again.",
        );
      },
    );
    return () => {
      here = false;
    };
  }, [change]);

  function onKeyDown(e: KeyboardEvent) {
    // A menu or a sheet of the window's takes its own Escape.
    if (e.key !== "Escape" || e.defaultPrevented) return;
    if (e.nativeEvent.isComposing) return;
    e.preventDefault();
    const back = stepBack(state);
    if (back) change(back);
    else onClose();
  }

  return (
    <section
      ref={setFrame}
      aria-label="Messages"
      tabIndex={-1}
      data-messages-corner="window"
      data-messages-window=""
      onKeyDown={onKeyDown}
      // Short enough for a toast over it.
      className={cn(
        corner,
        "h-[min(35rem,calc(100dvh-5rem))] w-90 flex-col overflow-hidden bg-canvas outline-none",
      )}
    >
      {content && frame ? (
        <content.Window
          {...setup}
          frame={frame}
          view={state}
          onView={(view: WindowView) => change(view)}
          onClose={onClose}
          askedFor={askedFor}
          onAnswered={() => askFor(null)}
        />
      ) : (
        <p role="status" className="m-auto text-fg-muted">
          Loading your messages…
        </p>
      )}
    </section>
  );
}
