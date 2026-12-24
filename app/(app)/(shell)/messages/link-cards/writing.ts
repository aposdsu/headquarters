import { websitesIn } from "@/lib/messages/addresses";
import type { EventOf } from "@/lib/messages/contract";
import { now } from "@/server/clock";
import { writingIn as eventIn } from "../event-cards/attach";
import type { MessagesModel, State } from "../model";

// The card of the link in what's being written in each chat. The service reads
// the page once, when the link is put in the box, and keeps the card for when
// the message is sent.

const KEPT = "link";

/** The service keeps a card 10 minutes for its message, and sending takes a moment. */
const WAITS_MS = 9.5 * 60_000;

type LinkCard = NonNullable<EventOf<"link">["card"]>;

type Writing = {
  /** The link that was asked about last, and what came of it. */
  address: string | null;
  card: LinkCard | null;
  /** When the service soon has the card no more. */
  cardUntil: number;
  /** What a Google file is called that only some people can open. */
  privateFile: string | null;
  /** Links the member chose to send without a card. */
  plain: readonly string[];
};
const NOTHING: Writing = {
  address: null,
  card: null,
  cardUntil: 0,
  privateFile: null,
  plain: [],
};

const all = (state: State) =>
  (state.kept[KEPT] ?? {}) as Readonly<Record<string, Writing>>;

export const writingIn = (state: State, chatId: string): Writing =>
  all(state)[chatId] ?? NOTHING;

function keep(model: MessagesModel, chatId: string, change: Partial<Writing>) {
  const writing = { ...writingIn(model.state, chatId), ...change };
  model.keep(KEPT, { ...all(model.state), [chatId]: writing });
}

/** The link a message with these words has its card for: its first. */
export function linkIn(text: string): string | null {
  const [address] = websitesIn(text);
  // HQ's own pages have no card.
  return address && URL.parse(address)?.origin !== window.location.origin
    ? address
    : null;
}

/** What shows above the box for these words, and goes with them. */
export function shownWith(
  state: State,
  chatId: string,
  text: string,
): Pick<Writing, "card" | "privateFile"> | null {
  const { address, privateFile, plain, ...kept } = writingIn(state, chatId);
  // Looked at here too: a phone that slept is late to drop it.
  const card = now().getTime() < kept.cardUntil ? kept.card : null;
  if (!address || (!card && !privateFile)) return null;
  // A message has one card, and an event was chosen.
  if (eventIn(state, chatId).attached) return null;
  return linkIn(text) === address && !plain.includes(address)
    ? { card, privateFile }
    : null;
}

/** Has the service read a link's page. */
export async function read(
  model: MessagesModel,
  chatId: string,
  address: string,
): Promise<void> {
  keep(model, chatId, { address, card: null, privateFile: null });
  const cardUntil = now().getTime() + WAITS_MS;
  const answer = await model.ask({ type: "read-link", address });
  const card = answer?.type === "link" ? answer.card : null;
  const privateFile = card ? null : await nameOfPrivate(address);
  // Another link took its place, or it was sent, while this was read.
  if (writingIn(model.state, chatId).address === address)
    keep(model, chatId, { card, cardUntil, privateFile });
}

/** Lets go of a card the message can't have any more, so none is promised. */
export function dropOld(model: MessagesModel, chatId: string) {
  const { card, cardUntil } = writingIn(model.state, chatId);
  if (card && now().getTime() >= cardUntil) keep(model, chatId, { card: null });
}

/** The link was taken out, so it's read again when it's put back. */
export function forget(model: MessagesModel, chatId: string) {
  if (writingIn(model.state, chatId).address)
    keep(model, chatId, { address: null, card: null, privateFile: null });
}

const GOOGLE_FILES = ["docs.google.com", "drive.google.com"];

/**
 * What a Google file is called, when not everyone can open it and HQ can tell.
 * Only this member is told: it never goes with the message.
 */
async function nameOfPrivate(address: string): Promise<string | null> {
  if (!GOOGLE_FILES.includes(URL.parse(address)?.hostname ?? "")) return null;
  const answer = await fetch("/api/messages/google-file", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ address }),
    signal: AbortSignal.timeout(15_000),
  })
    .then((r) => (r.ok ? (r.json() as Promise<{ name: string | null }>) : null))
    .catch(() => null);
  return answer?.name ?? null;
}

/** Sends this link without its card. */
export function keepPlain(
  model: MessagesModel,
  chatId: string,
  address: string,
) {
  const { plain } = writingIn(model.state, chatId);
  keep(model, chatId, { plain: [...plain, address] });
}

/** What was written went, so a link put in next is a new one. */
export const sent = (model: MessagesModel, chatId: string) =>
  keep(model, chatId, NOTHING);
