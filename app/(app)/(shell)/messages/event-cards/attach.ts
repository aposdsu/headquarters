import { ADDRESS, eventCards, type Attached } from "./store";
import type { MessagesModel } from "../model";

/** Changes the event that goes with what's written in a chat. */
export function attach(
  model: MessagesModel,
  chatId: string,
  one: Pick<Attached, "id" | "title" | "address"> | null,
) {
  eventCards.attach(chatId, one && { ...one, someCannot: false });
  // The same words again, so the box is drawn with it.
  model.setDraft(chatId, model.state.drafts[chatId] ?? "");
  if (!one) return;
  eventCards.look(one.id);
  void whoCannot(model, chatId, one.id);
}

/** Finds out whether some people in the chat can't see the event. */
async function whoCannot(model: MessagesModel, chatId: string, event: string) {
  const people = model.state.rooms[chatId]?.people.map((p) => p.memberId) ?? [];
  const answer = await fetch(ADDRESS, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, people }),
  })
    .then((r) => (r.ok ? (r.json() as Promise<{ everyone: boolean }>) : null))
    .catch(() => null);
  const now = eventCards.attachedTo(chatId);
  if (answer?.everyone === false && now?.id === event)
    eventCards.attach(chatId, { ...now, someCannot: true });
}

/** Takes the event off once it's sent. Returns how to stop. */
export function detachWhenSent(model: MessagesModel): () => void {
  const seen = new Set<string>();
  return model.subscribe(() => {
    for (const { id, chatId, extras } of model.state.unsent) {
      if (seen.has(id)) continue;
      seen.add(id);
      eventCards.wrote(chatId);
      if (extras.event && eventCards.attachedTo(chatId)?.id === extras.event)
        eventCards.attach(chatId, null);
    }
  });
}
