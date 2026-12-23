import type { MessagesModel, State } from "../model";
import { ADDRESS, eventCards, inTime } from "./store";

// The event that goes with what's being written in each chat. The model keeps
// it, so the box is drawn with it and it's there when the member comes back.

const KEPT = "event";

export type Attached = {
  id: string;
  title: string | null;
  /** The address it was pasted as, which comes back when it's taken off. */
  address: string | null;
  /** Who in the chat can see it. Null until HQ has said. */
  seenBy: "everyone" | "some" | "unknown" | null;
};

type Writing = {
  attached: Attached | null;
  /** Addresses the member chose to send as plain links. */
  plain: readonly string[];
};
const NOTHING: Writing = { attached: null, plain: [] };

const all = (state: State) =>
  (state.kept[KEPT] ?? {}) as Readonly<Record<string, Writing>>;

export const writingIn = (state: State, chatId: string): Writing =>
  all(state)[chatId] ?? NOTHING;

function keep(model: MessagesModel, chatId: string, change: Partial<Writing>) {
  const writing = { ...writingIn(model.state, chatId), ...change };
  model.keep(KEPT, { ...all(model.state), [chatId]: writing });
}

/** Puts an event with what's written. */
export function attach(
  model: MessagesModel,
  chatId: string,
  one: Omit<Attached, "seenBy">,
) {
  keep(model, chatId, { attached: { ...one, seenBy: null } });
  eventCards.look(one.id);
  void askWhoSees(model, chatId, one.id);
}

/** Takes it off. The address it came from is a plain link from then on. */
export function detach(model: MessagesModel, chatId: string) {
  const { attached, plain } = writingIn(model.state, chatId);
  keep(model, chatId, {
    attached: null,
    plain: attached?.address ? [...plain, attached.address] : plain,
  });
}

/** What was written went, so an address pasted next is a new one. */
export const sent = (model: MessagesModel, chatId: string) =>
  keep(model, chatId, NOTHING);

/** Finds out whether some people in the chat can't see the event. */
async function askWhoSees(model: MessagesModel, chatId: string, event: string) {
  const people = model.state.rooms[chatId]?.people.map((p) => p.memberId) ?? [];
  const answer = await fetch(ADDRESS, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, people }),
    signal: inTime(),
  })
    .then((r) => (r.ok ? (r.json() as Promise<{ everyone: boolean }>) : null))
    .catch(() => null);
  const { attached } = writingIn(model.state, chatId);
  if (attached?.id !== event) return;
  const seenBy = !answer ? "unknown" : answer.everyone ? "everyone" : "some";
  keep(model, chatId, { attached: { ...attached, seenBy } });
}
