"use client";

import { useEffect, useRef, useState } from "react";
import { TYPE } from "@/components/ui/type";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useBlocked } from "../blocking/use-blocked";
import { useMessages, useModel } from "../context";
import { goTo } from "../quoted";
import { shortName } from "../words";
import { dropsMention } from "./model";

/** "@ Hannah mentioned you", while that message hasn't been on screen. */
export function MentionButton({ chat }: { chat: ChatView }) {
  // Another chat starts over.
  return <Unseen key={chat.chatId} chat={chat} />;
}

type Waiting = { id: string; from: string };

function Unseen({ chat }: { chat: ChatView }) {
  const { model, me, nameOf } = useMessages();
  const { chatId, you } = chat;
  const room = useModel((state) => state.rooms[chatId]);
  const blocked = useBlocked();
  // Reading past it, or in another tab, doesn't mean it was seen here.
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  /** The one that's here and out of sight. */
  const [off, setOff] = useState<string | null>(null);
  const place = useRef<HTMLSpanElement>(null);

  const item = room?.items.find((one) => one.id === waiting?.id);
  const over =
    waiting !== null &&
    (seen.has(waiting.id) ||
      blocked.includes(waiting.from) ||
      // Deleted, or edited to mention someone else.
      (item?.kind === "message" &&
        !item.mentions.some((one) => one.memberId === me)));
  const { mentionedBy: from, mentionedIn: id } = you;
  const next =
    from && id && !seen.has(id) && !blocked.includes(from)
      ? { id, from }
      : null;
  if (over && waiting.id !== next?.id) setWaiting(next);
  else if (!waiting && next) setWaiting(next);

  // The same while it isn't loaded: only what arrives says so.
  const waitingId = waiting?.id;
  useEffect(() => {
    if (!waitingId) return;
    return model.onEvent((event) => {
      if (dropsMention(event, waitingId, me))
        setSeen((some) => new Set([...some, waitingId]));
    });
  }, [model, waitingId, me]);

  const watched = item && !over ? item.id : null;
  useEffect(() => {
    if (!watched) return;
    const row = place.current!.parentElement!.querySelector(
      `[data-row="${CSS.escape(watched)}"]`,
    );
    if (!row) return;
    const sight = new IntersectionObserver(
      (entries) => {
        if (!entries.at(-1)!.isIntersecting) return setOff(watched);
        setSeen((some) => new Set([...some, watched]));
      },
      { root: row.closest('[role="group"]'), rootMargin: "-8px 0px" },
    );
    sight.observe(row);
    return () => sight.disconnect();
  }, [watched]);

  // One that isn't loaded is out of sight too.
  const shows = waiting !== null && !over && (!item || off === waiting.id);
  const names = (room?.people ?? []).map((person) => person.name);
  return (
    <>
      <span ref={place} hidden />
      {shows && (
        <button
          type="button"
          // Which gives that message the focus, because this button leaves.
          onClick={() => void goTo(model, chatId, waiting.id)}
          className={cn(
            // Just above the button that goes to the newest message.
            "absolute right-3.5 bottom-[3.625rem] flex min-h-11 max-w-[calc(100%-1.75rem)] items-center rounded-full border border-border-default bg-canvas px-3.5 font-semibold text-link shadow-overlay hover:bg-control-hover",
            TYPE.body,
          )}
        >
          <span className="truncate">
            {`@ ${shortName(nameOf(waiting.from, chatId), names)} mentioned you`}
          </span>
        </button>
      )}
    </>
  );
}
