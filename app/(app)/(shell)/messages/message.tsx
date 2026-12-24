"use client";

import { CircleAlert, Ellipsis } from "lucide-react";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { TYPE } from "@/components/ui/type";
import { withUndo } from "@/components/ui/undo";
import type { ChatView, MessageView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useHidden } from "./blocking/use-blocked";
import { PersonPhoto } from "./chat-photo";
import { useMessages, useParts, useTools } from "./context";
import { MentionedName } from "./mentioning/name";
import { useMessageOptions } from "./message-options";
import { inOrder } from "./part";
import type { Row, Said } from "./rows";
import { TextButton } from "./states";
import { useSwipeRight } from "./use-swipe-right";
import {
  clockTime,
  folded,
  goneSays,
  isOnlyEmoji,
  pieces,
  type Piece,
  shortName,
} from "./words";

// One message: its bubble, what it holds, and what's under it.

/** What's drawn of a message the chat was asked to go to. */
export const WENT_TO =
  "outline-offset-2 outline-accent-emphasis group-data-went-to/message:outline-2";

export function Message({
  chat,
  names,
  row: { said, first, last },
  tapped,
  onTap,
  times,
  wentTo,
}: {
  chat: ChatView;
  /** Everyone in the chat by name, to tell two with one first name apart. */
  names: readonly string[];
  row: Extract<Row, { kind: "said" }>;
  /** Its time shows under it, on a phone or tablet. */
  tapped: boolean;
  onTap: (id: string) => void;
  /** The chat is being swiped to show every message's time. */
  times: boolean;
  /** The chat was asked to go to this one, so it's outlined. */
  wentTo: boolean;
}) {
  const { me, timeZone, nameOf } = useMessages();
  const parts = useParts();
  const tools = useTools();
  const { message, unsent } = said;
  const mine = said.from === me;
  const group = chat.kind !== "direct";
  // Only one that was just written rises from the box, once.
  const [rises] = useState(unsent !== null);
  const name = nameOf(said.from, chat.chatId);
  const time = clockTime(said.at, timeZone);
  const { view, show } = useHidden(chat, said.view);
  const shown = message && !view.gone && !view.hidden ? view : null;
  const at = shown && { chat, message: shown, mine };
  const gone = message?.gone && !message.hidden ? message : null;
  const row = useRef<HTMLDivElement>(null);
  const swipe =
    at &&
    parts.map((part) => part.swipeRight?.({ ...at, ...tools })).find((s) => s);
  const swiping = useSwipeRight(row, swipe?.choose ?? null);
  const body = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const options = useMessageOptions(
    at ?? (gone && { chat, message: gone, mine }),
    {
      body,
      more,
      onTap: () => onTap(said.id),
    },
  );

  return (
    <>
      <div
        ref={row}
        data-row={said.id}
        data-went-to={wentTo ? "" : undefined}
        // Takes the focus once it's gone to. Its bubble's outline shows where.
        tabIndex={wentTo ? -1 : undefined}
        data-at={said.at}
        {...options.row}
        className={cn(
          "group/message relative px-3",
          wentTo && "outline-none!",
          first ? "mt-3" : "mt-0.5",
          // Holding a message is for its options, not for choosing its words.
          options.has &&
            "pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]",
        )}
      >
        {swipe && swiping && (
          <span
            aria-hidden
            className="absolute top-1/2 left-2.5 -mt-[1.0625rem] flex size-8.5 -translate-x-(--swiped) [scale:calc(0.6+0.4*var(--swiped-part))] items-center justify-center rounded-full bg-control-hover opacity-(--swiped-part) group-data-swiped-far/message:bg-accent-emphasis group-data-swiped-far/message:text-white"
          >
            <swipe.icon className="size-4.5" />
          </span>
        )}
        <div
          className={cn("flex items-end gap-2", mine && "flex-row-reverse")}
          style={{ transform: "translateX(calc(var(--aside, 0px) * -1))" }}
        >
          {group && !mine && (
            <span className="w-[min(1.875rem,9vw)] shrink-0">
              {last && <PersonPhoto memberId={said.from} size="message" />}
            </span>
          )}
          <div
            ref={body}
            className={cn(
              "flex max-w-[min(78%,27.5rem)] min-w-0 flex-col",
              mine ? "items-end" : "items-start",
              rises &&
                "transition-none fade-in-30 slide-in-from-bottom-7 motion-safe:animate-in motion-safe:duration-[240ms] motion-safe:ease-[cubic-bezier(0.16,1,0.3,1)]",
            )}
          >
            {group && !mine && first ? (
              <span className={cn("px-3 pb-0.5 font-semibold", TYPE.small)}>
                <span aria-hidden>{shortName(name, names)}</span>
                <span className="sr-only">{`${name}, ${time}: `}</span>
              </span>
            ) : (
              <span className="sr-only">{`${name}, ${time}: `}</span>
            )}
            <Content
              said={view === said.view ? said : { ...said, view }}
              onShow={show}
              chat={chat}
              mine={mine}
              first={first}
              last={last}
            />
            {at &&
              parts.map(
                ({ UnderMessage }, i) =>
                  UnderMessage && <UnderMessage key={i} {...at} />,
              )}
          </div>
          {options.has && (
            <button
              ref={more}
              type="button"
              {...options.button}
              aria-label={`Options for ${mine ? "your" : `${name}'s`} message, ${time}`}
              className="flex size-7 shrink-0 items-center justify-center self-center rounded-full opacity-0 group-hover/message:opacity-100 hover:bg-control-hover focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:hidden"
            >
              <Ellipsis aria-hidden className="size-4" />
            </button>
          )}
          <span
            aria-hidden
            className={cn(
              "self-center whitespace-nowrap text-fg-muted tabular-nums pointer-coarse:hidden",
              "invisible group-hover/message:visible",
              TYPE.small,
            )}
          >
            {time}
          </span>
        </div>
        {times && (
          <span
            aria-hidden
            className={cn(
              "absolute top-1/2 right-3 -translate-y-1/2 text-fg-muted tabular-nums",
              TYPE.small,
            )}
          >
            {time}
          </span>
        )}
        {tapped && !unsent && (
          <Under mine={mine} group={group}>
            <span className="tabular-nums">{time}</span>
            {options.has && (
              <button
                type="button"
                {...options.button}
                className="relative min-h-6 shrink-0 px-2 font-semibold text-link before:absolute before:inset-x-0 before:-inset-y-2.5"
              >
                Options
              </button>
            )}
          </Under>
        )}
        {unsent && <UnsentLine id={unsent.id} state={unsent.state} />}
      </div>
      {/* Beside the row and not in it, or a tap in the options would reach it too. */}
      {options.view}
    </>
  );
}

function Under({
  mine,
  group,
  children,
}: {
  mine: boolean;
  group: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-6 flex-wrap items-center gap-x-2 px-3 pt-0.5 text-fg-muted",
        TYPE.small,
        mine ? "justify-end" : group && "pl-[calc(min(1.875rem,9vw)+1.25rem)]",
      )}
    >
      {children}
    </div>
  );
}

/** "Sending…", "Waiting to send", or "Not sent." with what to do about it. */
function UnsentLine({
  id,
  state,
}: {
  id: string;
  state: "sending" | "waiting" | "failed";
}) {
  const { model } = useMessages();
  if (state !== "failed") {
    return (
      <Under mine group={false}>
        <span aria-live="off">
          {state === "sending" ? "Sending…" : "Waiting to send"}
        </span>
      </Under>
    );
  }
  return (
    <Under mine group={false}>
      <span role="alert" className="flex items-center gap-1 text-danger-fg">
        <CircleAlert aria-hidden className="size-3.5 shrink-0" />
        Not sent.
      </span>
      <TextButton onClick={() => model.sendAgain(id)}>Try again</TextButton>
      <TextButton
        onClick={() => {
          const undo = model.deleteUnsent(id);
          toast.success("Deleted. It was never sent.", withUndo(undo));
        }}
      >
        Delete
      </TextButton>
    </Under>
  );
}

/** What a message holds, and its words in a bubble. */
function Content({
  said,
  onShow,
  chat,
  mine,
  first,
  last,
}: {
  said: Said;
  /** Brings back one written by someone this member blocked. */
  onShow: () => void;
  chat: ChatView;
  mine: boolean;
  first: boolean;
  last: boolean;
}) {
  const { parts } = useMessages();
  const { view, text } = said;
  const gone = view.gone
    ? goneSays(view.gone, mine)
    : view.hidden
      ? "Message from someone you blocked."
      : null;
  if (gone) {
    return (
      <p
        className={cn(
          "rounded-[1.1875rem] border border-dashed border-border-field px-3 py-2 text-fg-muted",
          WENT_TO,
          TYPE.body,
        )}
      >
        {gone}
        {!view.gone && (
          <>
            {" "}
            <TextButton onClick={onShow}>Show</TextButton>
          </>
        )}
      </p>
    );
  }
  const holds = inOrder(parts.map((part) => part.holds)).filter((one) =>
    one.has(view),
  );
  const draw = (place: "above" | "under" | "instead") =>
    holds
      .filter((one) => one.place === place)
      .map(({ Show }, i) => (
        <Show key={i} chat={chat} message={view} mine={mine} />
      ));
  const words = !holds.some((one) => one.place === "instead") && text.trim();
  return (
    <>
      {draw("above")}
      {draw("instead")}
      {words &&
        (isOnlyEmoji(text) && !view.replyTo ? (
          <p
            className={cn(
              "rounded-[1.1875rem] px-1 py-0.5 text-[2.5rem] leading-[1.1]",
              WENT_TO,
            )}
          >
            {text.trim()}
          </p>
        ) : (
          <Bubble
            text={text}
            mentions={view.mentions}
            chatId={chat.chatId}
            mine={mine}
            first={first}
            last={last}
          />
        ))}
      {draw("under")}
    </>
  );
}

/** Words in a bubble, for a part that draws a message in its own way too. */
export function Bubble({
  text,
  mentions,
  chatId,
  href,
  mine,
  first,
  last,
}: {
  text: string;
  mentions?: MessageView["mentions"];
  chatId: string;
  /** Where all of it leads, when it's one link. */
  href?: string;
  mine: boolean;
  first: boolean;
  last: boolean;
}) {
  const [open, setOpen] = useState(false);
  const start = open ? null : folded(text);
  const shown: Piece[] = href
    ? [{ text, href, newTab: true }]
    : pieces(
        start ?? text,
        start === null
          ? mentions
          : // Whole, or its start would be marked as a name.
            mentions?.filter((one) =>
              start.startsWith(
                text.slice(one.start, one.start + one.length),
                one.start,
              ),
            ),
      );
  return (
    <div
      className={cn(
        "max-w-full rounded-[1.1875rem] px-[0.8125rem] py-2 text-base leading-[1.35] wrap-anywhere whitespace-pre-wrap",
        WENT_TO,
        // The inner corners of a run are nearly square.
        mine ? "bg-accent-emphasis text-white" : "bg-control-hover",
        mine
          ? [!first && "rounded-tr-md", !last && "rounded-br-md"]
          : [!first && "rounded-tl-md", !last && "rounded-bl-md"],
      )}
    >
      {shown.map((piece, i) =>
        piece.memberId ? (
          <MentionedName
            key={i}
            chatId={chatId}
            memberId={piece.memberId}
            mine={mine}
          >
            {piece.text}
          </MentionedName>
        ) : piece.href ? (
          <a
            key={i}
            href={piece.href}
            {...(piece.newTab && {
              target: "_blank",
              rel: "noopener noreferrer",
            })}
            // PostHog is never told that a shared link was tapped.
            className="ph-no-capture underline underline-offset-3 focus-visible:outline-current"
          >
            {/* Always left to right, whatever the words around it are. */}
            <bdi dir="ltr">{piece.text}</bdi>
          </a>
        ) : (
          <Fragment key={i}>{piece.text}</Fragment>
        ),
      )}
      {start !== null && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="font-semibold underline underline-offset-3 focus-visible:outline-current"
        >
          Read more
        </button>
      )}
    </div>
  );
}
