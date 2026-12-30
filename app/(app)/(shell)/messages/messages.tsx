"use client";

import { useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { toast } from "sonner";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { cn } from "@/lib/utils";
import { useTwoPanes } from "../../_shell/side-column-room";
import builtParts from "./_parts/index.generated";
import { AboutChat } from "./about";
import { Chat } from "./chat";
import { MessagesProvider, useMessages, type Messages } from "./context";
import { wasChosen } from "./chosen";
import { ChatList } from "./list";
import { measured } from "./measuring";
import { createModel } from "./model";
import type { PartSheet, ScreenPart } from "./part";
import type { MessagesService, Person } from "./service";
import { Sheets } from "./sheets";
import { Nothing } from "./states";
import { useDrag } from "./use-drag";
import { useStartChat } from "./use-start-chat";
import { MESSAGES, useView, type Addresses, type Nav } from "./use-view";

// The whole Messages page: the list, a chat and a chat's page. Phones show one
// at a time, each sliding over the one before; wider screens show them side by
// side.

const PARTS: readonly ScreenPart[] = builtParts;

type ScreensProps = {
  /** Reaches the service; null when there's none. It never changes. */
  load: () => Promise<MessagesService | null>;
  timeZone: string;
  parts?: readonly ScreenPart[];
};

export function MessagesPage({
  addresses = MESSAGES,
  ...props
}: ScreensProps & { addresses?: Addresses }) {
  return (
    <MessagesScreens {...props} nav={useView(addresses)}>
      <NeedsJavaScriptNote>
        Messages need JavaScript. Turn it on in your browser to read and send
        them.
      </NeedsJavaScriptNote>
      <Panes />
      <StartWith />
    </MessagesScreens>
  );
}

const always = () => true;

/** What every screen of Messages reaches, on the page or in the small window. */
export function MessagesScreens({
  load,
  timeZone,
  parts = PARTS,
  nav,
  corner,
  mayTakeFocus = always,
  children,
}: ScreensProps & {
  nav: Nav;
  children: ReactNode;
} & Partial<Pick<Messages, "corner" | "mayTakeFocus">>) {
  const [model] = useState(() => createModel({ timeZone }));
  const [service, setService] = useState<MessagesService | null>(null);
  const [people, setPeople] = useState<ReadonlyMap<string, Person> | null>(
    null,
  );
  /** How their being signed in ended while the page was open. */
  const [ended, setEnded] = useState<"signed-out" | "gone" | null>(null);
  const [peopleFailed, setPeopleFailed] = useState(false);
  const [extra, setExtra] = useState<PartSheet | null>(null);
  /** What New message starts out looking for. */
  const [search, setSearch] = useState("");
  const { chatId } = nav.view;

  const readPeople = useCallback(async (from: MessagesService | null) => {
    setPeopleFailed(false);
    const all = await from?.people().catch(() => null);
    if (all) setPeople(new Map(all.map((person) => [person.id, person])));
    else setPeopleFailed(true);
  }, []);

  useEffect(() => {
    let here = true;
    void load()
      .catch(() => null)
      .then((loaded) => {
        if (!here) return;
        const found = measured(loaded, model);
        setService(found);
        if (found?.typed) model.keepTyped(found.typed);
        const connection = found?.connect({
          signedOut: () => setEnded("signed-out"),
          gone(why) {
            setEnded("gone");
            // Signing out leads to the sign-in screen by itself. Whoever signed
            // in instead gets Messages made for them.
            if (why === "someone-else") window.location.reload();
          },
        });
        model.start(connection ?? null, found?.me);
        void readPeople(found);
      });
    const stops = parts.flatMap((part) => part.start?.(model) ?? []);
    return () => {
      here = false;
      for (const stop of stops) stop();
      // The menu's count keeps the connection, which still has the chat open.
      model.open(null);
      model.stop();
    };
  }, [load, model, parts, readPeople]);

  // Also after `load` changes, which closes the open chat with its connection.
  useEffect(() => model.open(chatId), [load, model, chatId]);

  const says = useMemo(
    () => (message: Parameters<Messages["says"]>[0]) => {
      for (const part of parts) {
        const words = part.says?.(message);
        if (words) return words;
      }
      return null;
    },
    [parts],
  );

  const messages: Messages = {
    model,
    service,
    me: service?.me ?? "",
    timeZone,
    parts,
    people,
    peopleFailed,
    loadPeople: () => void readPeople(service),
    nav,
    newMessageSearch: search,
    findInNewMessage(name) {
      setSearch(name);
      nav.openSheet("new");
    },
    showSheet(sheet) {
      setExtra(sheet);
      nav.openSheet("extra");
    },
    nameOf(memberId, inChat) {
      const listed = people?.get(memberId)?.name;
      if (listed) return listed;
      const { rooms, chats } = model.state;
      const known = [
        ...(inChat ? [rooms[inChat]?.people, chats[inChat]?.first] : []),
        ...Object.values(chats).map((chat) => chat.first),
      ];
      const person = known
        .flatMap((some) => some ?? [])
        .find((one) => one.memberId === memberId);
      return person && person.gone !== "account-deleted"
        ? person.name
        : "Former member";
    },
    says,
    corner,
    mayTakeFocus,
    signedOut: ended === "signed-out",
  };
  // The app is on its way to the sign-in screen. Until it's there, nobody else
  // at this computer sees any of it.
  if (ended === "gone") return null;

  return (
    <MessagesProvider value={messages}>
      {children}
      <Sheets extra={extra} />
    </MessagesProvider>
  );
}

/**
 * "Message" on someone's profile leads here with who it's for. Pressing it
 * starts the chat. The address alone, which anyone could have sent, only finds
 * the person in New message.
 */
function StartWith() {
  const memberId = useSearchParams().get("with");
  const { nav, service, people, peopleFailed, findInNewMessage } =
    useMessages();
  const { start } = useStartChat();
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!memberId) {
      // Next keeps this page after it's left, so the same person can be next.
      done.current = null;
      return;
    }
    if (done.current === memberId) return;
    if (!service || (!people && !peopleFailed)) return;
    done.current = memberId;
    // This address isn't one to come back to.
    nav.go({ chatId: null, about: false }, { replace: true });
    if (!wasChosen(memberId)) {
      findInNewMessage(people?.get(memberId)?.name ?? "");
      return;
    }
    void start([memberId]).then((failed) => {
      if (failed) toast.error(failed);
    });
  });
  return null;
}

const pane =
  "flex min-h-0 min-w-0 flex-col bg-canvas two-panes:border-l two-panes:border-border-default";
// On a phone a pane covers the screen, HQ's own bars included, and slides. A
// finger going sideways over it is ours (use-drag.ts); up, down and pinching
// stay the browser's.
const slides =
  "one-pane:fixed one-pane:inset-x-0 one-pane:top-0 one-pane:z-40 one-pane:h-dvh one-pane:touch-pan-y one-pane:touch-pinch-zoom one-pane:ease-[cubic-bezier(0.32,0.72,0,1)] one-pane:motion-safe:duration-300";
// A pane coming in shows at once, or nothing in it could take focus yet. One
// going away hides only after it has slid.
const showing = "one-pane:motion-safe:transition-transform";
const hiding =
  "one-pane:invisible one-pane:motion-safe:transition-[transform,translate,visibility]";
const away = cn(hiding, "one-pane:translate-x-full");

function Panes() {
  const { nav } = useMessages();
  const { chatId, about } = nav.view;
  const wide = useTwoPanes();
  const chatPane = useRef<HTMLElement>(null);
  const aboutPane = useRef<HTMLElement>(null);
  const [times, setTimes] = useState(false);
  const [chatSwiping, setChatSwiping] = useState(false);
  const [aboutSwiping, setAboutSwiping] = useState(false);

  // The chat a phone is sliding away stays drawn. Opening one again is a new
  // visit, which starts at what's new.
  const [visit, setVisit] = useState({ chatId, count: 0 });
  const [wasAt, setWasAt] = useState(chatId);
  if (wasAt !== chatId) {
    setWasAt(chatId);
    if (chatId) setVisit({ chatId, count: visit.count + 1 });
  }
  const shown = wide ? chatId : (chatId ?? visit.chatId);

  useDrag(chatPane, {
    enabled: !wide && chatId !== null && !about && nav.sheet === null,
    onBack: nav.up,
    onSwiping: setChatSwiping,
    onTimes: setTimes,
  });
  useDrag(aboutPane, {
    enabled: !wide && about,
    onBack: nav.up,
    onSwiping: setAboutSwiping,
    onTimes: () => {},
  });
  useKeyboardRoom(chatPane, !wide && chatId !== null);

  // On a phone an open chat covers HQ's own bars (app/globals.css). Next keeps
  // this page in the document, hidden, after a link in it is followed, so this
  // is set only while the page is showing: hiding it runs the cleanup. The bars
  // are back while a finger takes the chat away, as the list is.
  useLayoutEffect(() => {
    const el = chatPane.current;
    if (!el || !chatId || chatSwiping) return;
    el.setAttribute("data-covers-page", "");
    return () => el.removeAttribute("data-covers-page");
  }, [chatId, chatSwiping]);

  // Back in the list, focus goes to the chat that was open.
  const left = useRef<string | null>(null);
  useEffect(() => {
    if (chatId) left.current = chatId;
    else if (left.current && !wide) {
      document
        .querySelector<HTMLElement>(`[data-chat="${CSS.escape(left.current)}"]`)
        ?.focus({ preventScroll: true });
      left.current = null;
    }
  }, [chatId, wide]);

  return (
    <div
      className={cn(
        // Edge to edge, past the shell's own padding. Without JavaScript nothing
        // in it would ever load.
        "-mx-4 [--panes:min(17.5rem,37vw)_minmax(0,1fr)] md:-mx-6 md:-mb-6 lg:-mx-4 lg:-mb-4 lg:[--panes:min(20rem,28vw)_minmax(0,1fr)] noscript:hidden! two-panes:grid two-panes:h-[calc(100dvh-var(--app-bar))] two-panes:grid-cols-(--panes) two-panes:grid-rows-[minmax(0,1fr)] two-panes:overflow-hidden",
        about && "min-[83.1875rem]:[--panes:20rem_minmax(0,1fr)_20rem]",
      )}
    >
      <ChatList
        className={cn(
          "one-pane:motion-safe:transition-[visibility] one-pane:motion-safe:duration-0",
          // Hidden only once the chat has slid over it.
          chatId &&
            !chatSwiping &&
            "one-pane:invisible one-pane:motion-safe:delay-300",
        )}
      />
      <section
        ref={chatPane}
        aria-label="Chat"
        className={cn(
          pane,
          slides,
          !chatId
            ? away
            : about && !aboutSwiping
              ? cn(hiding, "one-pane:motion-safe:delay-300")
              : showing,
          about && "two-panes:max-[83.1875rem]:hidden",
        )}
      >
        {shown ? (
          <Chat
            key={`${shown} ${visit.count}`}
            chatId={shown}
            open={chatId !== null}
            times={times}
          />
        ) : (
          <Nothing title="Choose a chat">Or start a new one.</Nothing>
        )}
      </section>
      <section
        ref={aboutPane}
        aria-label="About this chat"
        className={cn(
          pane,
          slides,
          about ? showing : cn(away, "two-panes:hidden"),
        )}
      >
        {shown && <AboutChat key={shown} chatId={shown} open={about} />}
      </section>
    </div>
  );
}

/**
 * Keeps a chat in the part of a phone's screen its keyboard leaves free. Some
 * phones lay the page out behind the keyboard and say so only here.
 */
function useKeyboardRoom(
  pane: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  useEffect(() => {
    const el = pane.current;
    const view = window.visualViewport;
    if (!el || !view || !enabled) return;
    const fit = () => {
      // Zoomed in, the page is meant to be bigger than what's in sight.
      if (view.scale > 1.01) return;
      el.style.setProperty("height", `${view.height}px`);
      el.style.setProperty("top", `${view.offsetTop}px`);
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
      el.style.removeProperty("height");
      el.style.removeProperty("top");
    };
  }, [pane, enabled]);
}
