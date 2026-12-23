"use client";

import { CalendarDays, Lock, Search, X } from "lucide-react";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { fieldClass } from "@/components/ui/field";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { may } from "@/lib/messages/may";
import type { UpcomingEvent } from "@/lib/messages/shared-event";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages } from "../context";
import type { Box } from "../part";
import { TextButton } from "../states";
import { eventIn } from "./address";
import { attach } from "./attach";
import { useKnown } from "./card";
import { ADDRESS, eventCards } from "./store";

// Adding an event to a message: chosen from the upcoming ones, or by its link.

/** The event about to be sent, above the box. */
export function EventAboveBox({ chat, box }: { chat: ChatView; box: Box }) {
  const { model, showSheet } = useMessages();
  const { chatId } = chat;
  const { text, setText } = box;
  const attached = useSyncExternalStore(
    eventCards.subscribe,
    () => eventCards.attachedTo(chatId),
    () => null,
  );
  const known = useKnown(attached?.id ?? null);
  const choosing = useSyncExternalStore(
    eventCards.subscribe,
    () => eventCards.choosing,
    () => null,
  );
  const mayAdd = may(chat.you, chat, "add");

  useEffect(() => {
    if (choosing?.chatId !== chatId) return;
    const { search } = choosing;
    eventCards.choose(null);
    const show = () =>
      showSheet({
        title: "Share an event",
        body: <ShareEvent chatId={chatId} search={search} />,
      });
    // The sheet it was asked from is still closing, which is a step back.
    const closing = (window.history.state as { messagesSheet?: string } | null)
      ?.messagesSheet;
    if (closing) window.addEventListener("popstate", show, { once: true });
    else show();
  }, [choosing, chatId, showSheet]);

  // An event's link becomes the event, unless there's one already.
  useEffect(() => {
    if (attached || !mayAdd) return;
    const found = eventIn(text, window.location.origin);
    if (!found || eventCards.isPlain(chatId, found.address)) return;
    setText(text.replace(found.address, "").replace(/ {2,}/g, " ").trimStart());
    attach(model, chatId, { ...found, title: null });
  });

  const takeOff = () => {
    const address = attached?.address;
    attach(model, chatId, null);
    if (!address) return;
    eventCards.keepPlain(chatId, address);
    setText(`${text.trim()} ${address}`.trim());
  };
  // One the sender can't see, or that isn't there, stays a link.
  const nothingThere = known?.readAt != null && !known.event;
  useEffect(() => {
    if (attached && nothingThere) takeOff();
  });

  if (!attached) return null;
  // The one without a title is still being read. Placeholder copy, not yet
  // worded by the designer.
  const title = known?.event?.title ?? attached.title ?? "Event";
  return (
    <>
      <div className="flex px-4 pt-2.5 pb-0.5">
        <div className="relative flex h-16 max-w-[min(15.625rem,100%)] items-center gap-2 rounded-[0.625rem] bg-control-hover pr-10 pl-3 text-sm">
          <CalendarDays aria-hidden className="size-5 shrink-0" />
          <span className="truncate">{title}</span>
          <button
            type="button"
            aria-label={`Remove ${title}`}
            onClick={() => {
              takeOff();
              box.focus();
            }}
            className="absolute top-1 right-1 flex size-6.5 items-center justify-center rounded-full bg-fg-default text-canvas before:absolute before:-inset-y-1 before:-right-1 before:-left-3.5"
          >
            <X aria-hidden className="size-3.5" strokeWidth={3} />
          </button>
        </div>
      </div>
      {attached.someCannot && (
        <p
          role="status"
          className="flex items-center gap-2 px-4 pt-2 pb-0.5 text-sm text-fg-muted"
        >
          <Lock aria-hidden className="size-4 shrink-0" />
          Only some people in this chat can see this event. The others get just
          the link.
        </p>
      )}
    </>
  );
}

/** "Share an event": the upcoming ones, soonest first. */
function ShareEvent({ chatId, search }: { chatId: string; search: string }) {
  const { model, nav } = useMessages();
  const [typed, setTyped] = useState(search);
  const [events, setEvents] = useState<UpcomingEvent[] | "failed" | null>(null);
  const words = useDeferredValue(typed.trim());

  const load = useCallback(async () => {
    const answer = await fetch(`${ADDRESS}?upcoming=1`)
      .then((r) =>
        r.ok ? (r.json() as Promise<{ events: UpcomingEvent[] }>) : null,
      )
      .catch(() => null);
    setEvents(answer?.events ?? "failed");
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- set once it's answered
    void load();
  }, [load]);

  if (events === "failed") {
    return (
      <p role="alert" className="py-4 text-center text-fg-muted">
        {/* Placeholder copy, not yet worded by the designer. */}
        {"Couldn't load the events. "}
        <TextButton
          onClick={() => {
            setEvents(null);
            void load();
          }}
        >
          Try again
        </TextButton>
      </p>
    );
  }
  const found = events?.filter((event) =>
    [event.title, event.when, event.place]
      .join(" ")
      .toLocaleLowerCase()
      .includes(words.toLocaleLowerCase()),
  );
  return (
    <>
      <div className="relative mb-2">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
        />
        <input
          type="search"
          aria-label="Search upcoming events"
          placeholder="Search upcoming events"
          autoComplete="off"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className={cn(fieldClass(), "pl-9")}
        />
      </div>
      {!found ? (
        // Placeholder copy, not yet worded by the designer.
        <div role="status" aria-label="Loading events…">
          <SkeletonRows />
        </div>
      ) : found.length === 0 ? (
        <p role="status" className="py-6 text-center text-fg-muted">
          {words
            ? `No upcoming events match "${words}".`
            : // Placeholder copy, not yet worded by the designer.
              "No upcoming events."}
        </p>
      ) : (
        <ul aria-label="Upcoming events">
          {found.map((event) => (
            <li key={event.id}>
              <button
                type="button"
                onClick={() => {
                  attach(model, chatId, {
                    id: event.id,
                    title: event.title,
                    address: null,
                  });
                  nav.closeSheet();
                }}
                className="-mx-4 box-content flex min-h-13 w-full items-center gap-3.5 px-4 py-1.5 text-left focus-inside hover:bg-control-hover"
              >
                <CalendarDays
                  aria-hidden
                  className="size-5 shrink-0 text-fg-muted"
                />
                <span className="min-w-0">
                  <span className="block wrap-anywhere">{event.title}</span>
                  <span
                    className={cn(
                      "block wrap-anywhere text-fg-muted",
                      TYPE.small,
                    )}
                  >
                    {[event.when, event.place].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
