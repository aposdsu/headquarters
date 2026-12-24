import type { MessageView, Quote } from "./shapes.ts";

/**
 * A message as one that answers it shows it, or a chat that pins it, for whom
 * the message was already made: one they can't be shown has only its id here.
 */
export function quoteOf(message: MessageView): Quote {
  const { id: messageId, from, at, text, gone, hidden, files } = message;
  if (gone) return { state: gone, messageId };
  if (hidden) return { state: "blocked", messageId };
  return {
    state: "shown",
    messageId,
    from,
    at,
    text,
    holds: {
      photos: files.filter((file) => file.kind === "photo").length,
      file: files.find((file) => file.kind === "file")?.name ?? null,
      poll: message.poll !== null,
      eventId: message.card?.kind === "event" ? message.card.eventId : null,
    },
  };
}
