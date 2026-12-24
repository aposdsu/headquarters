import type { EventOf } from "@/lib/messages/contract";
import { may } from "@/lib/messages/may";
import { LIMITS, type ChatView } from "@/lib/messages/shapes";
import type { MessagesModel, State } from "../model";

// Who's online, who's typing and how far others have read, as the service tells
// it. The service leaves out everyone this member may not be told of.

/** How long after someone's last word their dots go. */
const TYPING_SHOWS_MS = 12_000;
/**
 * How often this tab says its member is typing. A little over the 8 seconds
 * after which the service passes it on again, or one that's early would be lost.
 */
const TYPING_EVERY_MS = 8_500;

type Seen = EventOf<"seen">["seen"];
type Typing = { chatId: string; memberId: string };
type Presence = {
  online: ReadonlySet<string>;
  /** In the order they began. */
  typing: readonly Typing[];
  /** Each chat's, from when it was last open. */
  seen: Readonly<Record<string, Seen>>;
};

const NAME = "presence";
const NOBODY: Presence = { online: new Set(), typing: [], seen: {} };

const presenceIn = (state: State) =>
  (state.kept[NAME] as Presence | undefined) ?? NOBODY;

export const isOnline = (state: State, memberId: string) =>
  presenceIn(state).online.has(memberId);
export const everyoneTyping = (state: State) => presenceIn(state).typing;

/** A chat bigger than this has no dots, no typing and no Seen. */
export const isSmall = (chat: ChatView) =>
  chat.kind === "direct" || chat.size <= LIMITS.smallGroup;

/** How many of the others in an open chat are online. */
export function onlineBesides(state: State, chatId: string): number {
  const me = state.you?.memberId;
  const { online } = presenceIn(state);
  return (state.rooms[chatId]?.people ?? []).filter(
    ({ memberId }) => memberId !== me && online.has(memberId),
  ).length;
}

/**
 * Who has seen the last message, when this member wrote it and nothing has come
 * after it.
 */
export function readersOfLast(state: State, chat: ChatView): string[] {
  const { chatId } = chat;
  const last = state.rooms[chatId]?.items.at(-1);
  if (!isSmall(chat) || !chat.you.inChat) return [];
  if (last?.kind !== "message" || last.gone) return [];
  if (last.from !== state.you?.memberId) return [];
  if (state.unsent.some((one) => one.chatId === chatId)) return [];
  return (presenceIn(state).seen[chatId] ?? [])
    .filter((one) => one.messageId === last.id)
    .map((one) => one.memberId);
}

/** Follows what the service says, and says when this member types. Answers how to stop. */
export function followPresence(model: MessagesModel): () => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const keep = (change: Partial<Presence>) =>
    model.keep(NAME, { ...presenceIn(model.state), ...change });

  const keyOf = ({ chatId, memberId }: Typing) => `${chatId} ${memberId}`;
  function stopped(who: Typing) {
    const key = keyOf(who);
    if (!timers.has(key)) return;
    clearTimeout(timers.get(key));
    timers.delete(key);
    keep({
      typing: everyoneTyping(model.state).filter((one) => keyOf(one) !== key),
    });
  }
  function types({ chatId, memberId }: Typing) {
    const who = { chatId, memberId };
    const key = keyOf(who);
    const known = timers.has(key);
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => stopped(who), TYPING_SHOWS_MS),
    );
    if (!known) keep({ typing: [...everyoneTyping(model.state), who] });
  }
  function forgetTimers() {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  }

  const stopEvents = model.onEvent((event) => {
    switch (event.type) {
      case "online": {
        const { online } = presenceIn(model.state);
        const now = new Set(event.all ? [] : online);
        for (const one of event.people) {
          if (one.online) now.add(one.memberId);
          else now.delete(one.memberId);
        }
        keep({ online: now });
        break;
      }
      case "typing":
        types(event);
        break;
      case "seen": {
        const { seen } = presenceIn(model.state);
        const { chatId } = event;
        const read = new Set(event.seen.map((one) => one.memberId));
        const others = event.all
          ? []
          : (seen[chatId] ?? []).filter((one) => !read.has(one.memberId));
        keep({ seen: { ...seen, [chatId]: [...others, ...event.seen] } });
        break;
      }
      case "message":
        // What they were typing is there.
        if (event.item.kind === "message")
          stopped({ chatId: event.item.chatId, memberId: event.item.from });
        break;
    }
  });

  let { drafts } = model.state;
  let said: { chatId: string; at: number } | null = null;
  const stopWatching = model.subscribe(() => {
    const { state } = model;
    const isOpen = state.connection.is === "open";
    const { online, typing } = presenceIn(state);
    // Nobody can say who's still there. The service says it all again once the
    // connection is back.
    if (!isOpen && (online.size > 0 || typing.length > 0)) {
      forgetTimers();
      keep({ online: NOBODY.online, typing: [] });
      return;
    }
    if (state.drafts === drafts) return;
    const before = drafts;
    ({ drafts } = state);
    if (!isOpen || !state.you?.showSeen) return;
    const chatId = Object.keys(drafts).find((id) => drafts[id] !== before[id]);
    const chat = chatId && state.chats[chatId];
    if (!chat || !isSmall(chat) || !may(chat.you, chat, "write")) return;
    const now = performance.now();
    if (said?.chatId === chatId && now - said.at < TYPING_EVERY_MS) return;
    said = { chatId, at: now };
    void model.ask({ type: "typing", chatId });
  });

  return () => {
    stopEvents();
    stopWatching();
    forgetTimers();
    // Nothing would take them away once it follows again.
    if (everyoneTyping(model.state).length > 0) keep({ typing: [] });
  };
}
