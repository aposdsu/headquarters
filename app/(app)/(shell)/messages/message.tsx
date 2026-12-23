"use client";

import { CircleAlert, Ellipsis } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TYPE } from "@/components/ui/type";
import { withUndo } from "@/components/ui/undo";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { PersonPhoto } from "./chat-photo";
import { useMessages, useParts } from "./context";
import { inOrder, type Choice } from "./part";
import type { Row, Said } from "./rows";
import { TextButton } from "./states";
import {
  clockTime,
  folded,
  goneSays,
  isOnlyEmoji,
  pieces,
  shortName,
} from "./words";

// One message: its bubble, what it holds, and what's under it.

export function Message({
  chat,
  names,
  row: { said, first, last },
  tapped,
  onTap,
  times,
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
}) {
  const { model, me, timeZone, nameOf } = useMessages();
  const parts = useParts();
  const { message, unsent } = said;
  const mine = said.from === me;
  const group = chat.kind !== "direct";
  // Only one that was just written rises from the box, once.
  const [rises] = useState(unsent !== null);
  const name = nameOf(said.from, chat.chatId);
  const time = clockTime(said.at, timeZone);
  const shown = message && !message.gone && !message.hidden ? message : null;
  const at = shown && { chat, message: shown, mine };
  const options = at
    ? inOrder(parts.map((part) => part.options?.({ ...at, model })))
    : [];

  return (
    <div
      data-row={said.id}
      data-at={said.at}
      onClick={(e) => {
        // Links and buttons in a message do their own thing.
        if ((e.target as Element).closest("a, button")) return;
        if (window.matchMedia("(pointer: coarse)").matches) onTap(said.id);
      }}
      onDoubleClick={(e) => {
        if (!at || (e.target as Element).closest("a, button")) return;
        for (const part of parts) part.onDoubleTap?.({ ...at, model });
      }}
      className={cn("group/message relative px-3", first ? "mt-3" : "mt-0.5")}
    >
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
          className={cn(
            "flex max-w-[min(78%,27.5rem)] min-w-0 flex-col",
            mine ? "items-end" : "items-start",
            rises &&
              "animate-in duration-[240ms] ease-[cubic-bezier(0.16,1,0.3,1)] fade-in-30 slide-in-from-bottom-7 motion-reduce:animate-none",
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
            said={said}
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
        {options.length > 0 && (
          <Options
            label={`Options for ${mine ? "your" : `${name}'s`} message, ${time}`}
            options={options}
            className="size-7 self-center rounded-full opacity-0 group-hover/message:opacity-100 hover:bg-control-hover focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:hidden"
          >
            <Ellipsis aria-hidden className="size-4" />
          </Options>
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
          {options.length > 0 && (
            <Options
              label="Options"
              options={options}
              className="relative min-h-6 px-2 font-semibold text-link before:absolute before:inset-x-0 before:-inset-y-2.5"
            >
              Options
            </Options>
          )}
        </Under>
      )}
      {unsent && <UnsentLine id={unsent.id} state={unsent.state} />}
    </div>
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

function Options({
  label,
  options,
  className,
  children,
}: {
  label: string;
  options: readonly Choice[];
  className: string;
  children: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        className={cn("flex shrink-0 items-center justify-center", className)}
      >
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {options.map(({ label: words, icon: Icon, danger, choose }) => (
          <DropdownMenuItem
            key={words}
            onSelect={choose}
            className={cn(danger && "text-danger-fg [&_svg]:text-current")}
          >
            <Icon aria-hidden />
            {words}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What a message holds, and its words in a bubble. */
function Content({
  said,
  chat,
  mine,
  first,
  last,
}: {
  said: Said;
  chat: ChatView;
  mine: boolean;
  first: boolean;
  last: boolean;
}) {
  const { parts } = useMessages();
  const { message, text } = said;
  const gone = message?.gone
    ? goneSays(message.gone, mine)
    : message?.hidden
      ? "Message from someone you blocked."
      : null;
  if (gone) {
    return (
      <p
        className={cn(
          "rounded-[1.1875rem] border border-dashed border-border-field px-3 py-2 text-fg-muted",
          TYPE.body,
        )}
      >
        {gone}
      </p>
    );
  }
  const holds = message
    ? inOrder(parts.map((part) => part.holds)).filter((one) => one.has(message))
    : [];
  const draw = (place: "above" | "under" | "instead") =>
    message &&
    holds
      .filter((one) => one.place === place)
      .map(({ Show }, i) => (
        <Show key={i} chat={chat} message={message} mine={mine} />
      ));
  const words = !holds.some((one) => one.place === "instead") && text.trim();
  return (
    <>
      {draw("above")}
      {draw("instead")}
      {words &&
        (isOnlyEmoji(text) ? (
          <p className="px-1 py-0.5 text-[2.5rem] leading-[1.1]">
            {text.trim()}
          </p>
        ) : (
          <Bubble text={text} mine={mine} first={first} last={last} />
        ))}
      {draw("under")}
    </>
  );
}

function Bubble({
  text,
  mine,
  first,
  last,
}: {
  text: string;
  mine: boolean;
  first: boolean;
  last: boolean;
}) {
  const [open, setOpen] = useState(false);
  const start = open ? null : folded(text);
  return (
    <div
      className={cn(
        "max-w-full rounded-[1.1875rem] px-[0.8125rem] py-2 text-base leading-[1.35] wrap-anywhere whitespace-pre-wrap",
        // The inner corners of a run are nearly square.
        mine
          ? "bg-accent-emphasis text-white outline-offset-2"
          : "bg-control-hover",
        mine
          ? [!first && "rounded-tr-md", !last && "rounded-br-md"]
          : [!first && "rounded-tl-md", !last && "rounded-bl-md"],
      )}
    >
      {pieces(start ?? text).map((piece, i) =>
        piece.href ? (
          <a
            key={i}
            href={piece.href}
            {...(piece.newTab && {
              target: "_blank",
              rel: "noopener noreferrer",
            })}
            className="underline underline-offset-3 focus-visible:outline-current"
          >
            {piece.text}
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
