import type { MessagesEvent } from "@/lib/messages/contract";
import { isFound, soughtIn } from "@/lib/messages/matching";
import type { MessageView } from "@/lib/messages/shapes";
import type { MessagesModel, State } from "../model";
import type { Nav } from "../use-view";
import { goTo } from "../quoted";

// Searching one chat: what's typed, what was found, and which one was gone to.
// It's kept while Messages is open, so the way back shows the same results, and
// never in the page's address.

/** The step the search is. */
export const SEARCH = "search";
/** The service refuses more. */
export const LONGEST = 100;
const SHORTEST = 2;

type Answer =
  | { is: "found"; messages: readonly MessageView[] }
  | { is: "limit"; until: number }
  | { is: "failed" };
export type Searching = {
  chatId: string;
  typed: string;
  /** The last answer, and what was asked: it stays while the next one is awaited. */
  answer: (Answer & { to: string }) | null;
  /** Which search was asked last: only its answer counts. */
  turn: number;
  /** The result last gone to, to be in sight again on the way back. */
  chosen: string | null;
  /** They're in the chat at that result, and the bar leads back. */
  left: boolean;
};

const NAME = "search";
export const searchIn = (state: State, chatId: string): Searching | null => {
  const kept = state.kept[NAME] as Searching | null | undefined;
  return kept?.chatId === chatId ? kept : null;
};
/** What the way back leads to the results for, or null when there's none. */
export const wayBackIn = (state: State, chatId: string): string | null => {
  const searching = searchIn(state, chatId);
  return searching?.left ? searching.typed.trim() : null;
};
const keptNow = (model: MessagesModel) =>
  (model.state.kept[NAME] as Searching | null | undefined) ?? null;
const change = (model: MessagesModel, changes: Partial<Searching>) => {
  const now = keptNow(model);
  if (now) model.keep(NAME, { ...now, ...changes });
};

const fresh = (chatId: string): Searching => ({
  chatId,
  typed: "",
  answer: null,
  turn: 0,
  chosen: null,
  left: false,
});

export const isLongEnough = (typed: string) => typed.trim().length >= SHORTEST;

/** Opens the search over a chat, with nothing in it. */
export function openSearch(model: MessagesModel, nav: Nav, chatId: string) {
  model.keep(NAME, fresh(chatId));
  nav.openSheet(SEARCH, { chatId, about: false });
}

/** Opens it again with what it had. */
export function backToResults(model: MessagesModel, nav: Nav) {
  change(model, { left: false });
  nav.openSheet(SEARCH);
}

export const endSearch = (model: MessagesModel) => model.keep(NAME, null);

export const type = (model: MessagesModel, chatId: string, typed: string) =>
  model.keep(NAME, {
    // The browser's Forward can open one that was closed.
    ...(searchIn(model.state, chatId) ?? fresh(chatId)),
    typed,
    ...(!isLongEnough(typed) && { answer: null }),
  });

/** Whether the last answer is to what's typed now. */
export const isAnswered = ({ typed, answer }: Searching) =>
  answer?.to === typed.trim();

let turns = 0;

/**
 * Asks for what's typed now. An answer that comes after more was typed is let
 * go, and so is one to an earlier search: the service ends that with a refusal.
 */
export async function search(model: MessagesModel) {
  const asked = keptNow(model);
  if (!asked || !isLongEnough(asked.typed)) return;
  const { chatId } = asked;
  const text = asked.typed.trim();
  const turn = ++turns;
  change(model, { turn });
  const event = await model.ask({ type: "search", chatId, text });
  const now = searchIn(model.state, chatId);
  if (now?.turn !== turn || now.typed.trim() !== text) return;
  const answer: Answer =
    event?.type === "found"
      ? { is: "found", messages: event.messages }
      : event?.type === "refused" &&
          event.why === "search-day-limit" &&
          event.until !== undefined
        ? { is: "limit", until: event.until }
        : { is: "failed" };
  change(model, { answer: { ...answer, to: text } });
}

/** Closes the search and goes to one it found, once the chat is uncovered. */
export function choose(model: MessagesModel, nav: Nav, messageId: string) {
  change(model, { chosen: messageId, left: true });
  showInChat(model, nav, keptNow(model)!.chatId, messageId);
}

// ---- Going to a message from a screen that covers its chat ----

const GOING = "going-to";
type Going = { chatId: string; messageId: string };
export const goingIn = (state: State, chatId: string): Going | null => {
  const going = state.kept[GOING] as Going | null | undefined;
  return going?.chatId === chatId ? going : null;
};

/** Uncovers the chat and notes where it goes: hidden, it can't be scrolled. */
export function showInChat(
  model: MessagesModel,
  nav: Nav,
  chatId: string,
  messageId: string,
) {
  model.keep(GOING, { chatId, messageId } satisfies Going);
  if (nav.sheet === SEARCH) nav.closeSheet(SEARCH);
  // A photo open over the chat's page: Back from the chat leads to that page.
  else if (nav.sheet) nav.go({ chatId, about: false });
  else nav.up();
}

export function arrive(model: MessagesModel, { chatId, messageId }: Going) {
  model.keep(GOING, null);
  void goTo(model, chatId, messageId);
}

// ---- What happens meanwhile ----

/** The results after something happened: without what can't be found any more. */
export function after(
  messages: readonly MessageView[],
  sought: string,
  event: MessagesEvent,
): readonly MessageView[] {
  if (event.type === "you") {
    const { blocked } = event.you;
    return messages.some(({ from }) => blocked.includes(from))
      ? messages.filter(({ from }) => !blocked.includes(from))
      : messages;
  }
  if (event.type !== "changed" || event.chatId !== messages[0]?.chatId)
    return messages;
  // Deleted for themselves, on another device.
  if (event.chat?.you.deleted) return [];
  const changed = new Map(event.messages.map((one) => [one.id, one]));
  if (!messages.some(({ id }) => changed.has(id))) return messages;
  return messages
    .map((one) => changed.get(one.id) ?? one)
    .filter((one) => isFound(one, sought));
}

export function start(model: MessagesModel) {
  const stopHearing = model.onEvent((event) => {
    const answer = keptNow(model)?.answer;
    if (answer?.is !== "found") return;
    const messages = after(answer.messages, soughtIn(answer.to), event);
    if (messages !== answer.messages)
      change(model, { answer: { ...answer, messages } });
  });
  // What happened while the connection was away isn't told: it's asked again.
  let was = model.state.connection.is;
  const stopLooking = model.subscribe(() => {
    const { is } = model.state.connection;
    if (is === was) return;
    was = is;
    if (is === "open" && keptNow(model)?.answer)
      change(model, { answer: null });
  });
  return () => {
    stopHearing();
    stopLooking();
  };
}
