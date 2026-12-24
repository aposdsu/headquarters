"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { excerpt, isIn, soughtIn, wordsIn } from "@/lib/messages/matching";
import type { ChatView, MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useTwoPanes } from "../../../_shell/side-column-room";
import { PersonPhoto } from "../chat-photo";
import { useMessages, useModel, useNow } from "../context";
import { Nothing, SkeletonChats, TextButton } from "../states";
import { useDrag } from "../use-drag";
import { clockTime, listTime } from "../words";
import {
  arrive,
  backToResults,
  choose,
  endSearch,
  goingIn,
  isAnswered,
  isLongEnough,
  LONGEST,
  search,
  SEARCH,
  searchIn,
  type,
  wayBackIn,
  type Searching,
} from "./model";

// Searching one chat: a field in its header's place with what was found under
// it, and the bar that leads back there from a result.

/** Asked once typing stops for this long. */
const TYPING_MS = 400;

export function SearchChat({ chat: { chatId } }: { chat: ChatView }) {
  const { model, nav, corner } = useMessages();
  const searching = useModel((state) => searchIn(state, chatId));
  const typed = searching?.typed ?? "";
  const answered = searching !== null && isAnswered(searching);
  const field = useRef<HTMLInputElement>(null);
  const { about } = nav.view;
  useEffect(() => {
    // Not while the chat's page is still in front of it.
    if (!about) field.current?.focus({ preventScroll: true });
  }, [about]);
  useEffect(() => {
    if (answered || !isLongEnough(typed)) return;
    const timer = setTimeout(() => void search(model), TYPING_MS);
    return () => clearTimeout(timer);
  }, [model, typed, answered]);

  const close = () => nav.closeSheet(SEARCH);
  const whole = useRef<HTMLDivElement>(null);
  const wide = useTwoPanes();
  // The chat is under it already, so nothing else changes on the way.
  useDrag(whole, {
    enabled: !wide && !about,
    onBack: close,
    onSwiping: () => {},
    onTimes: () => {},
  });
  return (
    <div
      ref={whole}
      className="flex min-h-0 flex-1 flex-col bg-canvas one-pane:ease-[cubic-bezier(0.32,0.72,0,1)] one-pane:motion-safe:transition-transform one-pane:motion-safe:duration-300"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        // It would empty the field, and close the small window.
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <div className="flex min-h-14 shrink-0 items-center gap-1 border-b border-border-default pr-2.5 pl-3">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-fg-muted"
          />
          <input
            ref={field}
            type="search"
            aria-label="Search this chat"
            placeholder="Search this chat"
            autoComplete="off"
            enterKeyHint="search"
            maxLength={LONGEST}
            value={typed}
            onChange={(e) => type(model, chatId, e.target.value)}
            className="h-11 w-full min-w-0 rounded-full bg-control-hover pr-3 pl-10 text-base leading-6 text-ellipsis placeholder:text-fg-muted lg:h-9 lg:text-sm pointer-coarse:h-11"
          />
        </div>
        <TextButton onClick={close}>Cancel</TextButton>
        {corner}
      </div>
      <div className="flex min-h-0 flex-1 touch-pan-y touch-pinch-zoom flex-col overflow-y-auto overscroll-contain pb-2.5">
        <Found searching={searching} />
      </div>
    </div>
  );
}

const none = "px-7 py-6 text-center text-fg-muted";

/** How a search is going, in one place that stays, or a screen reader wouldn't say it. */
function Status({ answer }: { answer: Searching["answer"] }) {
  if (!answer) return <span className="sr-only">Searching…</span>;
  if (answer.is !== "found") return null;
  const count = answer.messages.length;
  if (count === 0)
    return (
      <Nothing key={answer.to} title={`No matches for "${answer.to}".`}>
        Search looks through the newest 20,000 messages in this chat.
      </Nothing>
    );
  return (
    // A new one for each search, or as many as last time wouldn't be read out.
    <span key={answer.to} className="sr-only">
      {count === 1 ? "1 result" : `${count} results`}
    </span>
  );
}

function Found({ searching }: { searching: Searching | null }) {
  const { model, timeZone } = useMessages();
  const asked = searching && isLongEnough(searching.typed) ? searching : null;
  const answer = asked?.answer;
  return (
    <>
      <div role="status">{asked && <Status answer={asked.answer} />}</div>
      {!asked && (
        <p className={none}>Finds words in messages, and file names.</p>
      )}
      {asked && !answer && (
        <SkeletonChats widths={[52, 38, 60]} photo="size-[min(2.5rem,13vw)]" />
      )}
      {answer?.is === "limit" && (
        <p role="alert" className={none}>
          {`You've reached today's limit for searching. You can search again after ${clockTime(answer.until, timeZone)}.`}
        </p>
      )}
      {answer?.is === "failed" && (
        <Nothing
          failed
          title="Couldn't search."
          action={<Button onClick={() => void search(model)}>Try again</Button>}
        />
      )}
      {answer?.is === "found" && answer.messages.length > 0 && (
        <Results
          messages={answer.messages}
          sought={soughtIn(answer.to)}
          chosen={asked!.chosen}
        />
      )}
    </>
  );
}

function Results({
  messages,
  sought,
  chosen,
}: {
  messages: readonly MessageView[];
  sought: string;
  chosen: string | null;
}) {
  const { model, nav, me, nameOf, timeZone } = useMessages();
  const now = useNow();
  const last = useRef<HTMLLIElement>(null);
  // Back from a result, it's in sight again.
  useEffect(() => {
    // Newer browsers answer this with a promise, which an effect mustn't return.
    void last.current?.scrollIntoView({ block: "center" });
  }, []);
  return (
    <ul aria-label="Search results" className="pt-1.5">
      {messages.map((message) => {
        const { id, chatId, from, at } = message;
        const words = wordsIn(message);
        return (
          <li key={id} ref={id === chosen ? last : null}>
            <button
              type="button"
              onClick={() => choose(model, nav, id)}
              className="flex w-full items-center gap-2.5 px-4 py-2 text-left focus-inside hover:bg-control-hover"
            >
              <PersonPhoto memberId={from} size="header" />
              <span className="grid min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate font-semibold">
                    {from === me ? "You" : nameOf(from, chatId)}
                  </span>
                  <span className={cn("shrink-0 text-fg-muted", TYPE.small)}>
                    {listTime(at, now, timeZone)}
                  </span>
                </span>
                <span className="truncate text-fg-muted">
                  {excerpt(
                    // A poll can be found by an option its question doesn't show.
                    words.find((some) => isIn(some, sought)) ?? words[0]!,
                    sought,
                  ).map(({ text, found }, i) =>
                    found ? (
                      <mark
                        key={i}
                        className="bg-attention-muted font-semibold text-fg-default"
                      >
                        {text}
                      </mark>
                    ) : (
                      text
                    ),
                  )}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** In the pinned message's place while a result is on screen: the way back. */
export function WayBack({ chat: { chatId } }: { chat: ChatView }) {
  const { model, nav } = useMessages();
  const sought = useModel((state) => wayBackIn(state, chatId));
  const going = useModel((state) => goingIn(state, chatId));
  const covered = nav.sheet === SEARCH || nav.view.about;
  useEffect(() => {
    if (going && !covered) arrive(model, going);
  }, [model, going, covered]);

  const bar = useRef<HTMLDivElement>(null);
  if (sought === null) return null;
  return (
    <div
      ref={bar}
      className={cn(
        "flex min-h-11 shrink-0 items-center border-b border-border-default bg-canvas-subtle",
        TYPE.body,
      )}
    >
      <button
        type="button"
        onClick={() => backToResults(model, nav)}
        className="min-h-11 min-w-0 flex-1 truncate px-4 text-left font-semibold text-link focus-inside hover:underline"
      >
        {`Back to results for "${sought}"`}
      </button>
      <button
        type="button"
        aria-label="Close search"
        onClick={() => {
          // The focus would go with the bar.
          bar.current?.parentElement
            ?.querySelector<HTMLElement>("[data-went-to]")
            ?.focus({ preventScroll: true });
          endSearch(model);
        }}
        className="flex size-11 shrink-0 items-center justify-center focus-inside hover:bg-control-hover"
      >
        <X aria-hidden className="size-4.5" />
      </button>
    </div>
  );
}
