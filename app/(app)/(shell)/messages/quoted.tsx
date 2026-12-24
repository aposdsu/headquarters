"use client";

import { toast } from "sonner";
import { TYPE } from "@/components/ui/type";
import type { Quote } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useBlocked } from "./blocking/use-blocked";
import { useMessages, useModel } from "./context";
import { addressOf, useKnown } from "./event-cards/card";
import { filesSay } from "./files/choose";
import type { MessagesModel } from "./model";
import { BLOCKED, goneSays, oneLine, pollSays, shortName } from "./words";

// Another message, as one that answers it or the bar of the pinned one shows
// it: who wrote it and how it starts, or why it can't be shown.

/** Goes to a message of the open chat, and says so when it can't. */
export async function goTo(
  model: MessagesModel,
  chatId: string,
  messageId: string,
) {
  if (!(await model.goTo(chatId, messageId)))
    toast.error("Couldn't go to that message. Try again.");
}

/** Who wrote it and its words on one line, or only why it can't be shown. */
export function useQuoted(
  chatId: string,
  quote: Quote,
): { from: string; words: string } | { why: string } {
  const { me, nameOf } = useMessages();
  const people = useModel((state) => state.rooms[chatId]?.people);
  const blocked = useBlocked();
  const isDirect = useModel((state) => state.chats[chatId]?.kind === "direct");
  const known = useKnown(quote.state === "shown" ? quote.holds.eventId : null);
  switch (quote.state) {
    case "deleted":
    case "removed":
      return { why: goneSays(quote.state, false) };
    case "earlier":
      return { why: "An earlier message" };
    case "blocked":
      return { why: BLOCKED };
  }
  const { from, text, holds } = quote;
  // Blocked since the service sent it. A one-to-one still shows what was said.
  if (!isDirect && blocked.includes(from)) return { why: BLOCKED };
  const names = (people ?? []).map((person) => person.name);
  return {
    from: from === me ? "You" : shortName(nameOf(from, chatId), names),
    words: holds.poll
      ? pollSays(text)
      : holds.link ||
        oneLine(text) ||
        filesSay(holds.photos, holds.file) ||
        (known?.event?.title ??
          (holds.eventId ? addressOf(holds.eventId) : "")),
  };
}

/** Over a reply: the message it answers, which a tap goes to. */
export function Quoted({
  chatId,
  quote,
  mine,
}: {
  chatId: string;
  quote: Quote;
  mine: boolean;
}) {
  const { model } = useMessages();
  const quoted = useQuoted(chatId, quote);
  const look = cn(
    // The words' own bubble covers its lower edge.
    "-mb-2.5 block max-w-full truncate rounded-2xl border border-border-default bg-canvas-subtle px-3 pt-1.5 pb-3.5 text-left text-fg-muted",
    mine && "self-end",
    TYPE.small,
  );
  const answers = <span className="sr-only">In reply to </span>;
  if ("why" in quoted)
    return (
      <span className={look}>
        {answers}
        <span>{quoted.why}</span>
      </span>
    );
  return (
    <button
      type="button"
      onClick={() => void goTo(model, chatId, quote.messageId)}
      className={cn(
        look,
        // All of its ring shows.
        "relative focus-inside hover:bg-control-hover focus-visible:z-1",
      )}
    >
      {answers}
      {`${quoted.from}: ${quoted.words}`}
    </button>
  );
}
