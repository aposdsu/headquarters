"use client";

import { CircleAlert, Clock, LoaderCircle, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { useMessages, useModel } from "./context";
import { clockTime } from "./words";

// What shows when there's nothing to read yet, or something is wrong.

function Band({
  icon: Icon,
  info = false,
  spins = false,
  children,
  action,
}: {
  icon: typeof WifiOff;
  info?: boolean;
  spins?: boolean;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-x-2 border-b px-4 py-2",
        info
          ? "border-accent-border bg-accent-muted"
          : "border-attention-border bg-attention-muted",
        TYPE.body,
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "size-4 shrink-0",
          info ? "text-link" : "text-attention-fg",
          spins &&
            "animate-spin [animation-duration:0.8s] motion-reduce:animate-none",
        )}
      />
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}

/** What's wrong with the connection, over the list or a chat. */
export function ConnectionBand({ over }: { over: "list" | "chat" }) {
  const { model, timeZone, signedOut } = useMessages();
  const trouble = useModel((state) => state.trouble);
  const connection = useModel((state) => state.connection);
  if (signedOut) {
    return (
      <Band
        icon={WifiOff}
        action={
          <TextButton
            onClick={() => {
              const here = window.location.pathname + window.location.search;
              // A full load: the page comes back made for whoever signs in.
              window.location.assign(
                `/session-ended?next=${encodeURIComponent(here)}`,
              );
            }}
          >
            Sign in
          </TextButton>
        }
      >
        {"You're signed out."}
      </Band>
    );
  }
  if (connection.is === "paused") {
    // A chat says it in the box's place.
    return over === "list" ? (
      <Band icon={Clock}>
        {`Messages are paused until ${clockTime(connection.until, timeZone)}. The app reached today's limit. Nothing you sent is lost.`}
      </Band>
    ) : null;
  }
  switch (trouble) {
    case "offline":
      return (
        <Band icon={WifiOff}>
          {over === "list"
            ? "You're offline. These may be out of date."
            : "You're offline. Messages send when you reconnect."}
        </Band>
      );
    case "reconnecting":
      return (
        <Band icon={LoaderCircle} info spins>
          Reconnecting…
        </Band>
      );
    case "lost":
      return (
        <Band
          icon={WifiOff}
          action={<TextButton onClick={model.reconnect}>Try again</TextButton>}
        >
          {"Couldn't reconnect."}
        </Band>
      );
    case null:
      return null;
  }
}

/** Words that do something, with a 44px place to tap on phones and tablets. */
export function TextButton({
  onClick,
  children,
  className,
}: {
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "relative inline-flex min-h-8 min-w-11 items-center justify-center rounded-md px-1.5 font-semibold text-link hover:underline",
        "before:absolute before:inset-x-0 before:-inset-y-1.5 lg:before:hidden pointer-coarse:before:block",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** A title and a line in the middle of what would be there. */
export function Nothing({
  title,
  children,
  action,
  failed = false,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  failed?: boolean;
}) {
  return (
    <div
      role={failed ? "alert" : undefined}
      className="m-auto flex flex-col items-center gap-1 px-7 py-11 text-center text-fg-muted"
    >
      {failed && <CircleAlert aria-hidden className="size-5 text-danger-fg" />}
      <p className="text-base leading-6 font-semibold text-fg-default">
        {title}
      </p>
      {children && <p>{children}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/** What a list or chat says when the day's openings are used up, or null. */
export function OpenedTooMany({ over }: { over: "list" | "chat" }) {
  const { timeZone } = useMessages();
  const until = useModel((state) => state.looksUntil);
  if (until === null) return null;
  const more = `You can open more after ${clockTime(until, timeZone)}. Nothing you typed is lost.`;
  return over === "list" ? (
    <Band icon={Clock}>{`You've opened a lot of chats today. ${more}`}</Band>
  ) : (
    <Nothing title="You can't open this chat right now.">{more}</Nothing>
  );
}

export function CouldNotLoad({
  what,
  onRetry,
  answered = false,
}: {
  what: string;
  onRetry: () => void;
  /** An answer came, and it was no, so it isn't the connection. */
  answered?: boolean;
}) {
  return (
    <Nothing
      failed
      title={`Couldn't load ${what}.`}
      action={<Button onClick={onRetry}>Try again</Button>}
    >
      {!answered && "Check your connection."}
    </Nothing>
  );
}

const bar =
  "animate-pulse rounded-full bg-control-hover motion-reduce:animate-none";

/** Rows of the list, or others with a photo, before they're here. */
export function SkeletonChats({
  widths,
  photo = "size-[min(3.5rem,18vw)]",
}: {
  widths: readonly number[];
  photo?: string;
}) {
  return (
    <div aria-hidden>
      {widths.map((width, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-2">
          <span className={cn("shrink-0", photo, bar)} />
          <span className="grid flex-1 gap-2.5">
            <span className={cn("h-3", bar)} style={{ width: `${width}%` }} />
            <span
              className={cn("h-3", bar)}
              style={{ width: `${width + 25}%` }}
            />
          </span>
        </div>
      ))}
    </div>
  );
}
export const CHAT_WIDTHS = [52, 38, 60, 45, 55, 40, 50];

/** Bubbles, before a chat is here. */
export function SkeletonBubbles() {
  return (
    <div aria-hidden className="grid gap-2.5 px-4 py-5">
      {[54, 38, 46, 62].map((width, i) => (
        <span
          key={i}
          className={cn("h-10", bar, i === 2 && "justify-self-end")}
          style={{ width: `${width}%` }}
        />
      ))}
    </div>
  );
}

/** Under a skeleton once it has taken 10 seconds; read out when it comes. */
export function StillLoading({ slow, what }: { slow: boolean; what: string }) {
  return (
    <p
      role="status"
      className={cn("px-4 py-2 text-center text-fg-muted", TYPE.small)}
    >
      {slow ? "Still loading…" : <span className="sr-only">{what}</span>}
    </p>
  );
}
