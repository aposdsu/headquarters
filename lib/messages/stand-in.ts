// A messages service that answers from memory, for building and testing screens
// and HQ's side without the real one. It keeps to the same contract, asks the
// same `may` and checks the same signatures. It does what every chat needs:
// lists, opening, older messages, sending and reading, reacting to a message, polls,
// editing or deleting your own, replying, pinning a message, searching a chat and
// listing its links, arranging your own list, and HQ's calls about reports. Any other command is refused.
//
// It never goes to the live site: screens reach it through load-stand-in.ts.

import {
  LIMITS,
  matchCall,
  readBody,
  readCommand,
  STATUS_PATH,
  type CallAnswer,
  type CallBody,
  type CallName,
  type ChatItem,
  type ChatPerson,
  type ChatState,
  type ChatView,
  type Command,
  type CommandOf,
  type Connection,
  type ConnectionState,
  type Line,
  type MemberState,
  type MessagesEvent,
  type MessageView,
  type PersonView,
  type Refusal,
  type ServiceSettings,
  type ShownLine,
} from "./contract.ts";
import { isOnly, websitesIn } from "./addresses.ts";
import { itemsOf, MEDIA_PAGE, type MediaItem } from "./media-items.ts";
import { isFound, soughtIn } from "./matching.ts";
import {
  mayPost,
  mayRead,
  outSince,
  whyNot,
  type MayChat,
  type MayPerson,
} from "./may.ts";
import { mentionsKept, wordsOf } from "./mentions.ts";
import { accessEnded, checkCall, signInAgainAt, type Secrets } from "./sign.ts";
import type { ReportedMessage } from "./parts/reports.ts";
import { madeUp, type MadeUp } from "./stand-in-chats.ts";
import { madeUpCard } from "./stand-in-links.ts";

export { CHATS, MEMBERS } from "./stand-in-chats.ts";

/** A made-up secret, for the stand-in and tests only. */
export const STAND_IN_SECRETS: Secrets = {
  current: "stand-in-messages-secret-for-tests-only",
};

/** How the connections behave. */
export type Behavior = {
  /** Everything arrives this much later. */
  slowMs: number;
  offline: boolean;
  /** The connection was lost: still trying, or given up until `retry`. */
  lost: "reconnecting" | "stopped" | null;
  /** Every command is refused with "failed". */
  failing: boolean;
  pausedUntil: number | null;
};

/** How HQ's calls are treated: answered, refused with 500, or never answered. */
export type CallBehavior = "answer" | "fail" | "silent";

type Message = {
  kind: "message";
  id: string;
  n: number;
  at: number;
  from: string;
  sent: Omit<CommandOf<"send">, "type" | "requestId" | "chatId" | "messageId">;
  editedAt: number | null;
  /** What it said before each edit, oldest first: only for a report. */
  earlier: (ReportedMessage["earlier"][number] & {
    mentions: MessageView["mentions"];
  })[];
  /** Whom an edit added a mention of, who aren't told. */
  quiet?: ReadonlySet<string>;
  deleted: boolean;
  /** Each person's, in the order they were made. */
  reactions: Map<string, { emoji: string; at: number }>;
  /** What each person chooses in its poll. */
  votes: Map<string, { options: number[]; at: number }>;
  pollEndedAt: number | null;
  /** Its link's card was taken off. */
  plain?: boolean;
  /** Removed for everyone, its words kept only for a report. */
  removed?: true;
  /** The report it was removed for. */
  removedFor?: string;
};
const isChanged = (item: Item) =>
  item.kind === "message" &&
  (item.deleted ||
    item.editedAt !== null ||
    item.reactions.size > 0 ||
    item.votes.size > 0 ||
    item.pollEndedAt !== null ||
    item.plain === true);
/** What a new message has none of yet. */
const unchanged = (): Pick<
  Message,
  "editedAt" | "earlier" | "deleted" | "reactions" | "votes" | "pollEndedAt"
> => ({
  editedAt: null,
  earlier: [],
  deleted: false,
  reactions: new Map(),
  votes: new Map(),
  pollEndedAt: null,
});
const isGone = (message: Message) =>
  message.deleted || message.removed === true;
/** The card a message has: an event's, or its first link's when that was asked for. */
function cardOf({ sent, plain }: Message): MessageView["card"] {
  if (sent.event) return { kind: "event", eventId: sent.event };
  return sent.card && !sent.poll && !plain
    ? madeUpCard(websitesIn(sent.text)[0])
    : null;
}
type SavedLine = {
  kind: "line";
  id: string;
  n: number;
  at: number;
  line: ShownLine;
};
type Item = Message | SavedLine;

type Chat = {
  id: string;
  state: ChatState;
  /**
   * The chat as it was when each person who's out of it went: all they're shown
   * of it, so nothing that changes later reaches them.
   */
  asTheyLeft: Map<string, ChatState>;
  items: Item[];
  /** The number of the last message each member has read. */
  read: Map<string, number>;
  /** What each member did to it on their own list. */
  arranged: Map<string, Arranged>;
  /** The id of the message pinned for everyone. */
  pinned: string | null;
  /** The id of the one it took the place of. */
  replaced: string | null;
};

type Arranged = {
  pinnedAt: number | null;
  mutedUntil: number | "for-good" | null;
  mentions: boolean;
  /** The number of the newest message when they archived or deleted it. */
  archivedN: number | null;
  clearedN: number | null;
  marked: boolean;
};
const AS_IT_CAME: Arranged = {
  pinnedAt: null,
  mutedUntil: null,
  mentions: true,
  archivedN: null,
  clearedN: null,
  marked: false,
};

/** One connection, from the service's side. */
type Tab = {
  memberId: string;
  signedInAt: number;
  /** The chat on screen. */
  openChat: string | null;
  /** Access ended or was never there, so nothing waits to be sent. */
  shut: boolean;
  tell(event: MessagesEvent): void;
  set(state: ConnectionState): void;
};

type ChangeOf<
  T extends
    | "react"
    | "vote"
    | "end-poll"
    | "edit"
    | "remove-card"
    | "delete"
    | "remove",
> = Omit<CommandOf<T>, "requestId">;

export type StandIn = {
  /** A tab's connection for this member, already signed in. */
  connect(memberId: string): Connection;
  behave(change: Partial<Behavior>): void;
  answerCalls(how: CallBehavior): void;
  /** Answers HQ's signed calls: give it to HQ's code in place of `fetch`. */
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
  /** Someone else writes, whatever the chat allows. A link they write has its card. */
  write(message: {
    chatId: string;
    from: string;
    text: string;
    /** The event it shares. */
    event?: string;
    /** The id of the message it answers. */
    replyTo?: string;
  }): void;
  /**
   * Someone reacts, votes, ends a poll, edits, deletes or removes, as if from a
   * tab of theirs. Answers why not when it's refused.
   */
  change(
    memberId: string,
    command:
      | ChangeOf<"react">
      | ChangeOf<"vote">
      | ChangeOf<"end-poll">
      | ChangeOf<"edit">
      | ChangeOf<"remove-card">
      | ChangeOf<"delete">
      | ChangeOf<"remove">,
  ): Refusal | null;
  /** Sends any event to a member's tabs, for what the stand-in doesn't do itself. */
  tell(memberId: string, event: MessagesEvent): void;
  /** Someone pins a message, or unpins it with null. Answers why not when it's refused. */
  pin(
    memberId: string,
    pin: { chatId: string; messageId: string | null },
  ): Refusal | null;
  /** What HQ's calls have left it holding, for tests. */
  readonly held: {
    chat(id: string): ChatState | null;
    /** The id of the newest message in a chat that says exactly this now. */
    messageSaying(chatId: string, text: string): string | null;
    /** The lines HQ sent for a chat, in the order they came. */
    lines(id: string): Line[];
    member(id: string): MemberState | null;
    readonly settings: ServiceSettings | null;
  };
};

/** How many messages a search answers with at most. */
const FOUND = 50;
/** The messages among these, the newest first. */
const messagesFrom = (items: readonly ChatItem[]) =>
  items.filter((item) => item.kind === "message").reverse();

export function createStandIn({
  secrets = STAND_IN_SECRETS,
  now = Date.now,
  start = madeUp(now()),
}: {
  secrets?: Secrets;
  now?: () => number;
  /** The members, chats and messages it starts with; `null` for none. */
  start?: MadeUp | null;
} = {}): StandIn {
  const chats = new Map<string, Chat>();
  const members = new Map<string, MemberState>();
  const endedAt = new Map<string, number>();
  const tabs = new Set<Tab>();
  /** The reports it keeps something for. */
  const reports = new Set<string>();
  let settings: ServiceSettings | null = null;
  let calls: CallBehavior = "answer";
  const behavior: Behavior = {
    slowMs: 0,
    offline: false,
    lost: null,
    failing: false,
    pausedUntil: null,
  };

  // ---- What a member may see ----

  const personIn = (chat: Chat, memberId: string) =>
    chat.state.people.find((p) => p.memberId === memberId);
  const mayPerson = (person: ChatPerson): MayPerson => ({
    inChat: person.inChat,
    isAdmin: person.isAdmin,
    lets: person.lets,
    maySend: members.get(person.memberId)?.maySend ?? false,
  });
  const sizeOf = (state: ChatState) =>
    state.people.filter((p) => p.inChat).length;
  const mayChat = (chat: Chat): MayChat => ({
    kind: chat.state.kind,
    size: sizeOf(chat.state),
    readOnly: chat.state.readOnly,
    takesMessages: chat.state.takesMessages,
  });
  const canSee = (person: ChatPerson, item: Item) =>
    mayRead(person.periods, item.at);
  const visible = (chat: Chat, person: ChatPerson) =>
    chat.items.filter(
      (item) =>
        canSee(person, item) &&
        item.n > (arrangedBy(chat, person.memberId).clearedN ?? 0),
    );
  const arrangedBy = (chat: Chat, memberId: string): Arranged =>
    chat.arranged.get(memberId) ?? AS_IT_CAME;
  const mutedUntil = (chat: Chat, memberId: string) => {
    const { mutedUntil: until } = arrangedBy(chat, memberId);
    return typeof until === "number" && until <= now() ? null : until;
  };
  const isArchived = (chat: Chat, person: ChatPerson) => {
    const { archivedN } = arrangedBy(chat, person.memberId);
    return (
      archivedN !== null &&
      (mutedUntil(chat, person.memberId) !== null ||
        !visible(chat, person).some(
          (item) =>
            item.kind === "message" &&
            item.n > archivedN &&
            !hasBlocked(person.memberId, item.from),
        ))
    );
  };
  const hasBlocked = (memberId: string, other: string) =>
    members.get(memberId)?.blocked.includes(other) ?? false;

  const personView = (person: ChatPerson): PersonView => ({
    memberId: person.memberId,
    name: person.name,
    isAdmin: person.isAdmin,
    gone: person.gone,
  });
  /** The chat as this person may know it: as it is, or as it was when they went. */
  const known = (chat: Chat, person: ChatPerson) =>
    chat.asTheyLeft.get(person.memberId) ?? chat.state;
  /** The other people, a one-to-one's even once they've left the chapter. */
  const othersIn = (state: ChatState, person: ChatPerson) => {
    const others = state.people.filter(
      (p) =>
        p.memberId !== person.memberId && (p.inChat || state.kind === "direct"),
    );
    // A chat with only yourself in it lists you, as the one it is with.
    return others.length === 0 && state.kind === "direct"
      ? state.people.filter((p) => p.memberId === person.memberId)
      : others;
  };
  /** Whether this person is told of it: not of a new one before anyone writes, unless they started it. */
  const isTold = ({ state, items }: Chat, memberId: string) =>
    state.kind === "event" ||
    state.kind === "chapter" ||
    state.startedBy === memberId ||
    items.some((item) => item.kind === "message");
  /** Whether it's on this person's list. One they left isn't, nor one they're out of with nothing to read. */
  const isDeleted = (chat: Chat, person: ChatPerson) =>
    arrangedBy(chat, person.memberId).clearedN !== null &&
    !visible(chat, person).some((item) => item.kind === "message");
  const isListed = (chat: Chat, person: ChatPerson) => {
    const { kind, startedBy } = chat.state;
    if (person.leftHow === "left" || !isTold(chat, person.memberId))
      return false;
    if (isDeleted(chat, person)) return false;
    return (
      person.inChat ||
      kind === "event" ||
      kind === "chapter" ||
      startedBy === person.memberId ||
      visible(chat, person).some((item) => item.kind === "message")
    );
  };
  /** Who's in it now, which someone who's out of it isn't told. */
  const peopleView = (chat: Chat, viewer: ChatPerson) =>
    viewer.inChat
      ? chat.state.people.filter((p) => p.inChat).map(personView)
      : [];

  /** A message as it was worded when this person went, or as it is while they're in the chat. */
  function asWordedFor(person: ChatPerson, message: Message): Message {
    const out = outSince(person.periods) ?? Infinity;
    const seen = message.earlier.filter((one) => one.until < out);
    const next = message.earlier[seen.length];
    if (!next) return message;
    return {
      ...message,
      sent: { ...message.sent, text: next.text, mentions: next.mentions },
      earlier: seen,
      editedAt: seen.at(-1)?.until ?? null,
    };
  }

  function quoteOf(
    chat: Chat,
    person: ChatPerson,
    messageId: string,
  ): MessageView["replyTo"] {
    if (!chat.items.some((item) => item.id === messageId))
      return { state: "deleted", messageId };
    const quoted = visible(chat, person).find((item) => item.id === messageId);
    if (quoted?.kind !== "message") return { state: "earlier", messageId };
    if (quoted.removed) return { state: "removed", messageId };
    if (quoted.deleted) return { state: "deleted", messageId };
    if (
      chat.state.kind !== "direct" &&
      hasBlocked(person.memberId, quoted.from)
    )
      return { state: "blocked", messageId };
    const card = cardOf(quoted);
    return {
      state: "shown",
      messageId,
      from: quoted.from,
      at: quoted.at,
      text: asWordedFor(person, quoted).sent.text,
      holds: {
        photos: 0,
        file: null,
        poll: quoted.sent.poll !== undefined,
        eventId: quoted.sent.event ?? null,
        ...(card?.kind === "link" &&
          isOnly(quoted.sent.text, card.address) && { link: card.title }),
      },
    };
  }

  /** The pinned message, only for someone in the chat who may read it. */
  function pinnedFor(chat: Chat, person: ChatPerson): ChatView["pinned"] {
    if (chat.pinned === null || !person.inChat) return null;
    const quote = quoteOf(chat, person, chat.pinned);
    return quote?.state === "shown" || quote?.state === "blocked"
      ? quote
      : null;
  }

  function itemView(chat: Chat, person: ChatPerson, item: Item): ChatItem {
    const { id, n, at } = item;
    if (item.kind === "line")
      return { kind: "line", id, chatId: chat.id, n, at, line: item.line };
    const { sent, from, removed, editedAt } = asWordedFor(person, item);
    if (isGone(item))
      return {
        ...itemView(chat, person, {
          ...item,
          deleted: false,
          removed: undefined,
        }),
        text: "",
        gone: removed ? "removed" : "deleted",
        replyTo: null,
        mentions: [],
        card: null,
        poll: null,
        reactions: [],
      } as MessageView;
    return {
      kind: "message",
      id,
      chatId: chat.id,
      n,
      at,
      from,
      text: sent.text,
      gone: null,
      editedAt,
      hidden: hasBlocked(person.memberId, from),
      silent: sent.silent ?? false,
      replyTo: sent.replyTo ? quoteOf(chat, person, sent.replyTo) : null,
      mentions: sent.mentions ?? [],
      files: [],
      card: cardOf(item),
      poll: pollFor(person, item),
      reactions: reactionsFor(person, item),
    };
  }

  /**
   * The most used first, without anyone this member blocked, and up to when
   * they went if they're out of the chat.
   */
  function reactionsFor(person: ChatPerson, { reactions }: Message) {
    const out = outSince(person.periods) ?? Infinity;
    const by = new Map<string, string[]>();
    for (const [memberId, { emoji, at }] of reactions)
      if (at < out && !hasBlocked(person.memberId, memberId))
        by.set(emoji, [...(by.get(emoji) ?? []), memberId]);
    return [...by]
      .map(([emoji, memberIds]) => ({ emoji, memberIds }))
      .sort((a, b) => b.memberIds.length - a.memberIds.length);
  }

  /**
   * The votes someone may be shown: up to when they went if they're out of the
   * chat. Someone they blocked counts too, because the list is the group's.
   */
  function votesFor(person: ChatPerson, { votes }: Message) {
    const out = outSince(person.periods) ?? Infinity;
    return [...votes].filter(([, { at }]) => at < out);
  }
  function pollFor(person: ChatPerson, message: Message): MessageView["poll"] {
    const { poll } = message.sent;
    if (!poll) return null;
    const votes = votesFor(person, message);
    const out = outSince(person.periods) ?? Infinity;
    const { pollEndedAt } = message;
    return {
      options: poll.options.map((text, i) => ({
        text,
        votes: votes.filter(([, { options }]) => options.includes(i)).length,
      })),
      many: poll.many,
      voters: votes.length,
      yours: message.votes.get(person.memberId)?.options ?? [],
      endedAt: pollEndedAt !== null && pollEndedAt < out ? pollEndedAt : null,
    };
  }

  function unreadOf(chat: Chat, person: ChatPerson): Message[] {
    const read = chat.read.get(person.memberId) ?? 0;
    return visible(chat, person).filter(
      (item): item is Message =>
        item.kind === "message" &&
        !isGone(item) &&
        item.n > read &&
        item.from !== person.memberId &&
        !hasBlocked(person.memberId, item.from),
    );
  }

  /** The mentions a message keeps: in a one-to-one, none. */
  const mentionsIn = (
    chat: Chat,
    text: string,
    asked: MessageView["mentions"] = [],
    /** What the message had until this edit. */
    before?: Pick<Message["sent"], "text" | "mentions">,
  ) => {
    if (chat.state.kind === "direct") return [];
    const had = before?.mentions ?? [];
    return mentionsKept(text, asked, (id, words) => {
      const person = personIn(chat, id);
      return (
        (person?.inChat === true && person.name === words) ||
        had.some(
          (one) => one.memberId === id && wordsOf(before!.text, one) === words,
        )
      );
    });
  };

  function chatView(chat: Chat, person: ChatPerson): ChatView {
    const state = known(chat, person);
    const items = visible(chat, person);
    const messages = items.filter((item) => item.kind === "message");
    const last = messages.at(-1) ?? items.at(-1);
    const unread = unreadOf(chat, person);
    const mention = unread.find(
      ({ sent, quiet }) =>
        !quiet?.has(person.memberId) &&
        sent.mentions?.some((one) => one.memberId === person.memberId),
    );
    const arranged = arrangedBy(chat, person.memberId);
    return {
      chatId: chat.id,
      kind: state.kind,
      name: state.name,
      description: state.description,
      photo: null,
      everyone: state.everyone,
      event: state.event,
      settings: state.settings,
      readOnly: state.readOnly,
      takesMessages: state.takesMessages,
      size: sizeOf(state),
      first: othersIn(state, person).slice(0, 4).map(personView),
      you: {
        ...mayPerson(person),
        lets: person.lets,
        leftHow: person.leftHow,
        unread: unread.length,
        markedUnread: arranged.marked,
        mentionedBy: mention?.from ?? null,
        mentionedIn: mention?.id ?? null,
        mutedUntil: mutedUntil(chat, person.memberId),
        mentionsThrough: arranged.mentions,
        pinnedAt: arranged.pinnedAt,
        archived: isArchived(chat, person),
        ...(isDeleted(chat, person) && { deleted: true }),
      },
      last: last ? itemView(chat, person, last) : null,
      movedAt: last?.at ?? person.periods.at(-1)?.from ?? 0,
      pinned: pinnedFor(chat, person),
    };
  }

  const youOf = (memberId: string, state: MemberState) => ({
    memberId,
    maySend: state.maySend,
    showSeen: state.showSeen,
    showOnline: state.showOnline,
    blocked: state.blocked,
  });

  // ---- Telling tabs ----

  const tabsOf = (memberId: string) =>
    [...tabs].filter((tab) => tab.memberId === memberId);

  /** Saves it and passes it on to everyone who can see it, but not to the tab that sent it. */
  function save(
    chat: Chat,
    item: Omit<Message, "n"> | Omit<SavedLine, "n">,
    sentFrom?: Tab,
  ) {
    const saved = { ...item, n: (chat.items.at(-1)?.n ?? 0) + 1 } as Item;
    const knewOfIt = new Set(
      chat.state.people.flatMap(({ memberId }) =>
        isTold(chat, memberId) ? [memberId] : [],
      ),
    );
    chat.items.push(saved);
    for (const person of chat.state.people) {
      if (!canSee(person, saved) || !isTold(chat, person.memberId)) continue;
      // The first message brings the chat with it.
      if (!knewOfIt.has(person.memberId)) tellChat(chat, person);
      const event: MessagesEvent = {
        type: "message",
        item: itemView(chat, person, saved),
      };
      for (const tab of tabsOf(person.memberId))
        if (tab !== sentFrom) tab.tell(event);
    }
    return saved;
  }

  // ---- What a browser asks ----

  function answer(tab: Tab, command: Command): MessagesEvent {
    const { requestId } = command;
    const refuse = (why: Refusal): MessagesEvent => ({
      type: "refused",
      requestId,
      why,
    });
    const member = members.get(tab.memberId);
    if (behavior.failing || !member) return refuse("failed");

    if (command.type === "list") return list(tab.memberId, member, command);
    if (command.type === "leave") tab.openChat = null;
    if (command.type === "leave" || command.type === "visible")
      return { type: "done", requestId };
    if (command.type === "mark") {
      mark(tab.memberId, command);
      return { type: "done", requestId };
    }
    if (command.type === "read-link")
      return { type: "link", requestId, card: madeUpCard(command.address) };
    // What's left is about one chat, and the person's place in it comes first.
    if (!("chatId" in command)) return refuse("bad-request");
    const chat = chats.get(command.chatId);
    const person = chat && personIn(chat, tab.memberId);
    if (!chat || !person) return refuse("not-found");

    const items = visible(chat, person);
    const view = (some: Item[]) =>
      some.map((item) => itemView(chat, person, item));
    const hidden = chat.items.some(
      (item) => item.n < (items[0]?.n ?? Infinity) && !canSee(person, item),
    );
    const size = LIMITS.messagesAtATime;

    switch (command.type) {
      case "open": {
        let from = Math.max(0, items.length - size);
        let to = items.length;
        if (command.around) {
          const middle = items.findIndex((item) => item.id === command.around);
          if (middle === -1) return refuse("gone");
          from = Math.max(0, middle - size / 2);
          to = middle + size / 2 + 1;
        }
        tab.openChat = chat.id;
        return {
          type: "chat",
          requestId,
          chat: chatView(chat, person),
          people: peopleView(chat, person),
          items: view(items.slice(from, to)),
          older: from > 0,
          newer: to < items.length,
          hidden: hidden && from === 0,
          firstUnread: unreadOf(chat, person)[0]?.id ?? null,
        };
      }
      case "older": {
        const end = items.findIndex((item) => item.id === command.before);
        if (end === -1) return refuse("gone");
        const from = Math.max(0, end - size);
        return {
          type: "page",
          requestId,
          chatId: chat.id,
          items: view(items.slice(from, end)),
          more: from > 0,
          hidden: hidden && from === 0,
        };
      }
      case "newer": {
        const from = items.findIndex((item) => item.id === command.after) + 1;
        if (from === 0) return refuse("gone");
        return {
          type: "page",
          requestId,
          chatId: chat.id,
          items: view(items.slice(from, from + size)),
          more: from + size < items.length,
          hidden: false,
        };
      }
      case "search":
        return {
          type: "found",
          requestId,
          chatId: chat.id,
          messages: messagesFrom(view(items))
            .filter((message) => isFound(message, soughtIn(command.text)))
            .slice(0, FOUND),
        };
      case "media": {
        const end = command.before
          ? items.findIndex((item) => item.id === command.before)
          : items.length;
        if (end === -1) return refuse("gone");
        const page: MediaItem[] = [];
        let more = false;
        for (const message of messagesFrom(view(items.slice(0, end)))) {
          const found = itemsOf(command.kind, message);
          more = page.length + found.length > MEDIA_PAGE;
          if (more) break;
          page.push(...found);
        }
        return { type: "media", requestId, chatId: chat.id, items: page, more };
      }
      case "pin-chat":
      case "mute":
      case "archive":
      case "delete-chat": {
        const why = arrange(chat, person, command);
        return why ? refuse(why) : { type: "done", requestId };
      }
      case "send":
        return send(tab, chat, person, command);
      case "pin": {
        const why = pin(chat, person, command);
        return why ? refuse(why) : { type: "done", requestId };
      }
      case "voters": {
        const message = items.find((item) => item.id === command.messageId);
        if (message?.kind !== "message" || isGone(message))
          return refuse("gone");
        const { poll } = message.sent;
        if (!poll) return refuse("bad-request");
        const why = whyNot(mayPerson(person), mayChat(chat), "react");
        if (why) return refuse(why);
        const votes = votesFor(person, message);
        return {
          type: "voters",
          requestId,
          messageId: message.id,
          options: poll.options.map((_, i) =>
            votes.flatMap(([id, { options }]) =>
              options.includes(i) ? [id] : [],
            ),
          ),
        };
      }
      case "react":
      case "vote":
      case "end-poll":
      case "edit":
      case "remove-card":
      case "remove":
      case "delete": {
        const why = change(chat, person, command);
        return why ? refuse(why) : { type: "done", requestId };
      }
      case "read": {
        const upTo = items.find((item) => item.id === command.upTo);
        if (!upTo) return refuse("gone");
        if (upTo.n > (chat.read.get(tab.memberId) ?? 0))
          readTo(chat, person, upTo.n);
        return { type: "done", requestId };
      }
      default:
        return refuse("bad-request");
    }
  }

  /** Pins a message for everyone, or none, or takes that back, or says why not. */
  function pin(
    chat: Chat,
    person: ChatPerson,
    {
      messageId,
      undo = false,
      again = false,
    }: Pick<CommandOf<"pin">, "messageId" | "undo" | "again">,
  ): Refusal | null {
    if (messageId !== null && !undo) {
      const message = visible(chat, person).find((one) => one.id === messageId);
      if (message?.kind !== "message" || isGone(message)) return "gone";
    }
    const why = whyNot(mayPerson(person), mayChat(chat), "pin");
    if (why || (again && chat.pinned !== null)) return why;
    if ((chat.pinned === messageId) !== undo) return null;
    if (undo && messageId === null) return null;
    [chat.pinned, chat.replaced] = undo
      ? [chat.replaced, null]
      : [messageId, messageId && chat.pinned];
    if (chat.state.kind !== "direct") {
      const key = crypto.randomUUID();
      const at = now();
      const what = messageId === null || undo ? "unpinned" : "pinned";
      const line = { key, at, byMemberId: person.memberId, what } as const;
      save(chat, { kind: "line", id: key, at, line });
    }
    for (const one of chat.state.people) if (one.inChat) tellChat(chat, one);
    return null;
  }

  /** Changes a message, or says why not. */
  function change(
    chat: Chat,
    person: ChatPerson,
    command: Parameters<StandIn["change"]>[1],
  ): Refusal | null {
    const { memberId } = person;
    const message = visible(chat, person).find(
      (item) => item.id === command.messageId,
    );
    if (message?.kind !== "message") return "gone";
    if (command.type === "delete") {
      if (message.from !== memberId) return "not-allowed";
      if (isGone(message)) return null;
      message.deleted = true;
      tellChanged(chat, message);
      return null;
    }
    if (command.type === "remove") {
      if (message.from === memberId) return "not-allowed";
      const why = whyNot(mayPerson(person), mayChat(chat), "remove");
      if (why || isGone(message)) return why;
      message.removed = true;
      tellChanged(chat, message);
      return null;
    }
    if (isGone(message)) return "gone";
    if (command.type === "react") {
      const why = whyNot(mayPerson(person), mayChat(chat), "react");
      if (why) return why;
      const { emoji } = command;
      if ((message.reactions.get(memberId)?.emoji ?? null) === emoji)
        return null;
      message.reactions.delete(memberId);
      if (emoji !== null) message.reactions.set(memberId, { emoji, at: now() });
      tellChanged(chat, message);
      return null;
    }
    if (command.type === "vote") return vote(chat, person, message, command);
    if (command.type === "remove-card") {
      if (message.from !== memberId) return "not-allowed";
      message.plain = command.removed;
      tellChanged(chat, message);
      return null;
    }
    if (command.type === "end-poll" && !message.sent.poll) return "bad-request";
    if (message.from !== memberId) return "not-allowed";
    const why = whyNot(mayPerson(person), mayChat(chat), "write");
    if (why) return why;
    if (command.type === "end-poll") {
      const { pollEndedAt } = message;
      if ((pollEndedAt !== null) === command.ended) return null;
      if (pollEndedAt !== null && now() > pollEndedAt + LIMITS.reopenPollMs)
        return "poll-ended";
      message.pollEndedAt = command.ended ? now() : null;
      tellChanged(chat, message);
      return null;
    }
    if (message.sent.poll) return "not-allowed";
    const { text } = command;
    // Before the time, for an edit sent again because its answer was lost.
    if (text === message.sent.text) return null;
    if (now() > message.at + LIMITS.editMs) return "edit-too-late";
    if (text.trim() === "" && !message.sent.event) return "empty";
    const before = message.sent.mentions ?? [];
    const had = new Set(before.map((one) => one.memberId));
    const mentions = mentionsIn(chat, text, command.mentions, message.sent);
    message.quiet = new Set(
      mentions
        .map((one) => one.memberId)
        .filter((id) => !had.has(id) || message.quiet?.has(id)),
    );
    message.earlier.push({
      text: message.sent.text,
      mentions: before,
      until: now(),
    });
    const card = cardOf(message);
    if (card?.kind === "link" && !websitesIn(text).includes(card.address))
      message.sent.card = false;
    message.sent = { ...message.sent, text, mentions };
    message.editedAt = now();
    tellChanged(chat, message);
    return null;
  }

  function vote(
    chat: Chat,
    person: ChatPerson,
    message: Message,
    { options }: Pick<CommandOf<"vote">, "options">,
  ): Refusal | null {
    const { poll } = message.sent;
    if (!poll) return "bad-request";
    const why = whyNot(mayPerson(person), mayChat(chat), "react");
    if (why) return why;
    if (message.pollEndedAt !== null) return "poll-ended";
    const chosen = [...new Set(options)].sort((a, b) => a - b);
    if (
      chosen.some((one) => one >= poll.options.length) ||
      (!poll.many && chosen.length > 1)
    )
      return "bad-request";
    const before = message.votes.get(person.memberId)?.options ?? [];
    if (before.join() === chosen.join()) return null;
    if (chosen.length === 0) message.votes.delete(person.memberId);
    else message.votes.set(person.memberId, { options: chosen, at: now() });
    tellChanged(chat, message);
    return null;
  }

  /**
   * Tells everyone who may read a message how it is now. People who are out of
   * the chat hear only that one is deleted, so its words leave their screens.
   * Only that changes the chat too: it may have been unread.
   */
  function tellChanged(chat: Chat, message: Message) {
    if (isGone(message)) {
      if (chat.pinned === message.id) chat.pinned = null;
      if (chat.replaced === message.id) chat.replaced = null;
    }
    for (const person of chat.state.people) {
      if (!canSee(person, message)) continue;
      if (!person.inChat && !isGone(message)) continue;
      for (const tab of tabsOf(person.memberId))
        tab.tell({
          type: "changed",
          chatId: chat.id,
          messages: [itemView(chat, person, message) as MessageView],
          chat: isGone(message) ? chatView(chat, person) : null,
          people: null,
        });
    }
  }

  /** Keeps how far this member has read, and tells all their tabs. */
  function readTo(chat: Chat, person: ChatPerson, n: number) {
    chat.read.set(person.memberId, n);
    if (arrangedBy(chat, person.memberId).marked)
      chat.arranged.set(person.memberId, {
        ...arrangedBy(chat, person.memberId),
        marked: false,
      });
    if (isTold(chat, person.memberId)) tellChat(chat, person);
  }

  /** Tells all of someone's tabs how a chat is for them now. */
  function tellChat(chat: Chat, person: ChatPerson) {
    for (const tab of tabsOf(person.memberId))
      tab.tell({
        type: "changed",
        chatId: chat.id,
        messages: [],
        chat: chatView(chat, person),
        people: null,
      });
  }

  /** What a member does to a chat on their own list. Null when it may. */
  function arrange(
    chat: Chat,
    person: ChatPerson,
    command: CommandOf<"pin-chat" | "mute" | "archive" | "delete-chat">,
  ): Refusal | null {
    const { memberId } = person;
    const was = arrangedBy(chat, memberId);
    const newest = chat.items.at(-1)?.n ?? 0;
    const change = (to: Partial<Arranged>) => {
      chat.arranged.set(memberId, { ...was, ...to });
      tellChat(chat, person);
      return null;
    };
    switch (command.type) {
      case "pin-chat": {
        if (!command.pinned) return change({ pinnedAt: null });
        const pinned = [...chats.values()].filter(
          (one) => arrangedBy(one, memberId).pinnedAt !== null,
        );
        if (!pinned.includes(chat) && pinned.length >= LIMITS.pinnedChats)
          return "pinned-chats-full";
        return change({ pinnedAt: was.pinnedAt ?? now(), archivedN: null });
      }
      case "mute":
        return change({
          mutedUntil: command.until,
          mentions: command.mentions,
          archivedN: isArchived(chat, person) ? was.archivedN : null,
        });
      case "archive":
        return change(
          command.archived
            ? { archivedN: newest, pinnedAt: null }
            : { archivedN: null },
        );
      case "delete-chat":
        chat.read.set(memberId, newest);
        return change({
          clearedN: newest,
          pinnedAt: null,
          archivedN: null,
          marked: false,
        });
    }
  }

  function mark(memberId: string, command: CommandOf<"mark">): void {
    for (const id of command.chatIds) {
      const chat = chats.get(id);
      const person = chat && personIn(chat, memberId);
      if (!person) continue;
      if (command.unread) {
        if (unreadOf(chat, person).length > 0) continue;
        const was = arrangedBy(chat, memberId);
        chat.arranged.set(memberId, { ...was, marked: true });
        tellChat(chat, person);
        continue;
      }
      const upTo = visible(chat, person).findLast(
        (item) => item.at <= command.upTo,
      );
      readTo(
        chat,
        person,
        Math.max(upTo?.n ?? 0, chat.read.get(memberId) ?? 0),
      );
    }
  }

  function list(
    memberId: string,
    member: MemberState,
    command: CommandOf<"list">,
  ): MessagesEvent {
    const all = [...chats.values()]
      .flatMap((chat) => {
        const person = personIn(chat, memberId);
        if (!person || !isListed(chat, person)) return [];
        const state = known(chat, person);
        const names = othersIn(state, person).map((p) => p.name);
        return [
          {
            view: chatView(chat, person),
            names: [state.name ?? "", ...names].map((n) => n.toLowerCase()),
          },
        ];
      })
      .sort(
        (a, b) =>
          (b.view.you.pinnedAt ?? 0) - (a.view.you.pinnedAt ?? 0) ||
          b.view.movedAt - a.view.movedAt,
      );
    const isNew = ({ you }: ChatView) => you.unread > 0 || you.markedUnread;
    const archived = all.filter(({ view }) => view.you.archived);
    const ends = all.flatMap(({ view: { you } }) =>
      typeof you.mutedUntil === "number" ? [you.mutedUntil] : [],
    );
    const words = command.search?.trim().toLowerCase();
    const shown = all
      .filter(
        ({ view, names }) =>
          (command.only !== "unread" || isNew(view)) &&
          (command.only !== "groups" || view.kind !== "direct") &&
          (words || view.you.archived === (command.only === "archived")) &&
          (!words || names.some((name) => name.includes(words))),
      )
      .map(({ view }) => view);
    const from = command.after
      ? shown.findIndex((chat) => chat.chatId === command.after) + 1
      : 0;
    const to = from + LIMITS.chatsAtATime;
    return {
      type: "list",
      requestId: command.requestId,
      you: youOf(memberId, member),
      chats: shown.slice(from, to),
      more: to < shown.length,
      ...(!command.after && {
        cleared: [...chats.entries()].flatMap(([chatId, chat]) => {
          const { clearedN } = arrangedBy(chat, memberId);
          return clearedN ? [{ chatId, upTo: clearedN }] : [];
        }),
      }),
      unread: all.filter(
        ({ view }) =>
          isNew(view) && view.you.mutedUntil === null && !view.you.archived,
      ).length,
      archived: archived.length,
      archivedUnread: archived.filter(({ view }) => isNew(view)).length,
      ...(ends.length > 0 && { muteEnds: Math.min(...ends) }),
    };
  }

  function send(
    tab: Tab,
    chat: Chat,
    person: ChatPerson,
    command: CommandOf<"send">,
  ): MessagesEvent {
    const { type: _type, requestId, chatId, messageId, ...sent } = command;
    const refuse = (why: Refusal): MessagesEvent => ({
      type: "refused",
      requestId,
      why,
    });
    const answered = (message: Item): MessagesEvent => ({
      type: "sent",
      requestId,
      chatId,
      messageId,
      n: message.n,
      at: message.at,
      ...((sent.mentions?.length || sent.card || isChanged(message)) &&
        canSee(person, message) && {
          message: itemView(chat, person, message) as MessageView,
        }),
    });
    for (const other of chats.values()) {
      const there = other.items.find((item) => item.id === messageId);
      if (!there) continue;
      // The same message again. Anyone else's id says nothing about it.
      return other === chat &&
        there.kind === "message" &&
        there.from === tab.memberId
        ? answered(there)
        : refuse("bad-request");
    }
    if (!mayPost(mayPerson(person), mayChat(chat), sent))
      return refuse(
        whyNot(mayPerson(person), mayChat(chat), "write") ?? "not-allowed",
      );
    if (
      sent.replyTo &&
      !visible(chat, person).some(
        (item) => item.kind === "message" && item.id === sent.replyTo,
      )
    )
      return refuse("gone");
    // Files are never here to send: nothing gave them an address.
    if (sent.files?.length) return refuse("bad-request");
    const mentions = mentionsIn(chat, sent.text, sent.mentions);
    const message = save(
      chat,
      {
        kind: "message",
        id: messageId,
        at: now(),
        from: tab.memberId,
        sent: { ...sent, mentions },
        ...unchanged(),
      },
      tab,
    );
    if (tab.openChat === chat.id && unreadOf(chat, person).length > 0)
      readTo(chat, person, message.n);
    return answered(message);
  }

  // ---- A tab's side ----

  /** How a tab's connection is doing, from how the service is behaving. */
  function currentState(): ConnectionState {
    if (behavior.offline) return { is: "offline" };
    if (behavior.lost) return { is: behavior.lost };
    if (behavior.pausedUntil !== null)
      return { is: "paused", until: behavior.pausedUntil };
    return { is: "open" };
  }

  function connect(memberId: string): Connection {
    const eventListeners = new Set<(event: MessagesEvent) => void>();
    const stateListeners = new Set<(state: ConnectionState) => void>();
    const waiting: Command[] = [];
    let lastList: Command | null = null;
    let lastOpen: Command | null = null;
    let state: ConnectionState = { is: "connecting" };

    const later = (run: () => void) => setTimeout(run, behavior.slowMs);
    const tab: Tab = {
      memberId,
      signedInAt: now(),
      openChat: null,
      shut: false,
      tell(event) {
        if (state.is !== "open") return;
        // A copy, as a real connection would give.
        const copy = structuredClone(event);
        later(() => {
          if (!tabs.has(tab) || state.is !== "open") return;
          for (const listener of eventListeners) listener(copy);
        });
      },
      set(next) {
        const opened = next.is === "open" && state.is !== "open";
        const again = opened && state.is !== "connecting";
        state = next;
        for (const listener of stateListeners) listener(state);
        if (!opened) return;
        // A new connection has no chat open until the tab opens one again.
        tab.openChat = null;
        if (again && lastList) deliver(lastList);
        if (again && lastOpen) deliver(lastOpen);
        for (const command of waiting.splice(0)) deliver(command);
      },
    };

    function deliver(command: Command) {
      later(() => {
        if (!tabs.has(tab) || state.is !== "open") return;
        const read = readCommand(JSON.stringify(command));
        tab.tell(
          read.ok
            ? answer(tab, read.value)
            : { type: "refused", requestId: read.requestId, why: read.why },
        );
      });
    }

    function start() {
      tab.signedInAt = now();
      tab.shut = false;
      tabs.add(tab);
      later(() => {
        if (!tabs.has(tab)) return;
        const ended = endedAt.get(memberId);
        const letIn =
          members.get(memberId)?.mayUse &&
          !(ended !== undefined && accessEnded(tab.signedInAt, ended));
        if (letIn) tab.set(currentState());
        else shut(tab);
      });
    }
    start();

    const listen = <T>(to: Set<T>, listener: T) => {
      to.add(listener);
      return () => void to.delete(listener);
    };
    return {
      get state() {
        return state;
      },
      address: "",
      send(command) {
        if (command.type === "list") lastList = command;
        if (command.type === "open") lastOpen = command;
        if (command.type === "leave") lastOpen = null;
        if (state.is === "open") {
          deliver(command);
          return "sent";
        }
        const asksForScreen =
          state.is === "connecting" &&
          (command.type === "list" || command.type === "open");
        if (
          asksForScreen ||
          (command.type === "send" && state.is !== "paused" && !tab.shut)
        ) {
          waiting.push(command);
          return "waiting";
        }
        return "not-sent";
      },
      onEvent: (listener) => listen(eventListeners, listener),
      onState: (listener) => listen(stateListeners, listener),
      retry() {
        if (state.is !== "stopped") return;
        tab.set({ is: "reconnecting" });
        start();
      },
      close() {
        tabs.delete(tab);
        eventListeners.clear();
        stateListeners.clear();
      },
    };
  }

  // ---- HQ's calls ----

  function newChat(id: string, state: ChatState): Chat {
    const chat: Chat = {
      id,
      state,
      asTheyLeft: new Map(),
      items: [],
      read: new Map(),
      arranged: new Map(),
      pinned: null,
      replaced: null,
    };
    follow(chat, state);
    chats.set(id, chat);
    return chat;
  }

  /** Takes a newer state, keeping the last one each person who went out was in. */
  function follow(chat: Chat, state: ChatState) {
    for (const { memberId, inChat } of state.people) {
      if (inChat) chat.asTheyLeft.delete(memberId);
      else if (!chat.asTheyLeft.has(memberId))
        chat.asTheyLeft.set(memberId, chat.state);
    }
    chat.state = withoutErased(state);
  }

  /** Whose account was erased: no state brings their place back. */
  const erased = new Set<string>();
  const withoutErased = (state: ChatState): ChatState =>
    erased.size === 0
      ? state
      : {
          ...state,
          people: state.people.filter((p) => !erased.has(p.memberId)),
        };

  /** A message as a report keeps it. */
  const reported = ({
    id,
    from,
    at,
    sent,
    removed,
    deleted,
    earlier,
  }: Message): ReportedMessage => ({
    id,
    from,
    at,
    text: sent.text,
    earlier: earlier.map(({ text, until }) => ({ text, until })),
    gone: removed ? "removed" : deleted ? "deleted" : null,
    eventId: sent.event ?? null,
    poll: sent.poll ? { options: sent.poll.options } : null,
    files: [],
  });

  const takes: {
    [N in CallName]?: (body: CallBody<N>, about: string) => CallAnswer<N>;
  } = {
    chat({ state, lines }, id) {
      const before = chats.get(id)?.state ?? null;
      const chat = chats.get(id) ?? newChat(id, state);
      const newer = !before || state.version > before.version;
      if (before && newer) follow(chat, state);
      // A line is saved by its key even when the state beside it is old.
      for (const line of lines) {
        if (chat.items.some((item) => item.id === line.key)) continue;
        save(chat, { kind: "line", id: line.key, at: line.at, line });
      }
      if (newer) {
        const wasIn = new Set(
          before?.people.flatMap((p) => (p.inChat ? [p.memberId] : [])),
        );
        for (const person of state.people) {
          // Someone already out of it isn't told that anything changed.
          if (!person.inChat && !wasIn.has(person.memberId)) continue;
          if (!isTold(chat, person.memberId)) continue;
          for (const tab of tabsOf(person.memberId))
            tab.tell({
              type: "changed",
              chatId: id,
              messages: [],
              chat: chatView(chat, person),
              people: peopleView(chat, person),
            });
        }
      }
      return { version: chat.state.version };
    },
    member(state, id) {
      const held = members.get(id);
      if (held && held.version >= state.version)
        return { version: held.version };
      members.set(id, state);
      for (const tab of tabsOf(id)) {
        tab.tell({ type: "you", you: youOf(id, state) });
        if (!state.mayUse) end(tab, now());
      }
      return { version: state.version };
    },
    settings(next) {
      if (!settings || next.version > settings.version) settings = next;
      return { version: settings.version };
    },
    close({ memberIds, endedAt: at }) {
      for (const id of memberIds) {
        const latest = Math.max(at, endedAt.get(id) ?? 0);
        endedAt.set(id, latest);
        for (const tab of tabsOf(id))
          if (accessEnded(tab.signedInAt, latest)) end(tab, latest);
      }
      return { ok: true };
    },
    versions({ chats: theirs }) {
      const known = new Map(theirs.map((chat) => [chat.id, chat.version]));
      return {
        send: theirs
          .filter((chat) => chats.get(chat.id)?.state.version !== chat.version)
          .map((chat) => chat.id),
        unknown: [...chats.keys()].filter((id) => !known.has(id)),
      };
    },
    report({ reportId, messageId, reporterId }, id) {
      const chat = chats.get(id);
      const person = chat && personIn(chat, reporterId);
      if (!chat || !person) return { found: false, messages: [] };
      const seen = visible(chat, person).filter((i) => i.kind === "message");
      const last = seen.findIndex((item) => item.id === messageId);
      if (messageId !== null && last === -1)
        return { found: false, messages: [] };
      reports.add(reportId);
      const copy =
        messageId === null ? [] : seen.slice(Math.max(0, last - 10), last + 1);
      return {
        found: true,
        messages: copy.map((one) => reported(asWordedFor(person, one))),
      };
    },
    "remove-reported"({ reportId, messageId }, id) {
      const chat = chats.get(id);
      const message = chat?.items.find((item) => item.id === messageId);
      if (!chat || message?.kind !== "message") return { removed: false };
      if (isGone(message)) return { removed: message.removedFor === reportId };
      message.removed = true;
      message.removedFor = reportId;
      tellChanged(chat, message);
      return { removed: true };
    },
    "report-links": ({ fileIds }) => ({
      files: [...new Set(fileIds)].map((id) => ({ id, addresses: null })),
    }),
    "delete-report"(_, id) {
      reports.delete(id);
      for (const { items } of chats.values())
        for (const item of items)
          if (item.kind === "message" && item.removedFor === id)
            item.removedFor = undefined;
      return { ok: true };
    },
    reports: () => ({ reportIds: [...reports] }),
    // It keeps no photos or files.
    "files-total": () => ({ bytes: 0 }),
    "delete-member"(_body, id) {
      members.delete(id);
      erased.add(id);
      for (const tab of tabsOf(id)) end(tab, now());
      for (const chat of chats.values()) {
        chat.state = withoutErased(chat.state);
        chat.asTheyLeft.delete(id);
        for (const [who, was] of chat.asTheyLeft)
          chat.asTheyLeft.set(who, withoutErased(was));
        chat.items = chat.items.filter(
          (item) => item.kind === "line" || item.from !== id,
        );
        const isThere = (one: string | null) =>
          chat.items.some((item) => item.id === one);
        if (!isThere(chat.pinned)) chat.pinned = null;
        if (!isThere(chat.replaced)) chat.replaced = null;
      }
      return { done: true };
    },
    "archive-chats"({ chatIds }) {
      for (const chat of chatIds.flatMap((id) => chats.get(id) ?? []))
        for (const person of chat.state.people) {
          const was = arrangedBy(chat, person.memberId);
          if (person.leftHow === "left" || was.pinnedAt !== null) continue;
          if (isArchived(chat, person)) continue;
          const archivedN = chat.items.at(-1)?.n ?? 0;
          chat.arranged.set(person.memberId, { ...was, archivedN });
          tellChat(chat, person);
        }
      return { ok: true };
    },
    "delete-chat"(_body, id) {
      chats.delete(id);
      return { ok: true };
    },
  };

  function end(tab: Tab, at: number) {
    tab.tell({ type: "ended", askAgainAt: signInAgainAt(at) });
    setTimeout(() => shut(tab), behavior.slowMs);
  }

  function shut(tab: Tab) {
    tab.shut = true;
    tab.set({ is: "stopped" });
    tabs.delete(tab);
  }

  async function handle(
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> {
    const request = new Request(input, init);
    if (calls === "silent") {
      // Until whoever asked gives up.
      // Their own signal: a request's copy of it can be collected before it stops.
      const signal = init?.signal ?? request.signal;
      return new Promise((_, reject) => {
        const stop = () => reject(signal.reason);
        if (signal.aborted) stop();
        signal.addEventListener("abort", stop);
      });
    }
    if (calls === "fail") return Response.json({ ok: false }, { status: 500 });

    const { pathname, search } = new URL(request.url);
    if (request.method === "GET" && pathname === STATUS_PATH)
      return Response.json({
        ok: behavior.pausedUntil === null,
        pausedUntil: behavior.pausedUntil,
      });
    const match = matchCall("service", request.method, pathname);
    const body = await request.text();
    const signed = await checkCall(
      secrets,
      { method: request.method, path: pathname + search, body },
      request.headers,
      now(),
      match?.call.key,
    );
    if (!signed) return Response.json({ ok: false }, { status: 401 });
    if (!match) return Response.json({ ok: false }, { status: 404 });
    const { name } = match.call;
    const take = takes[name] as
      ((body: unknown, about: string | null) => unknown) | undefined;
    if (!take) return Response.json({ ok: false }, { status: 501 });
    const read = readBody(name, body);
    if (!read.ok)
      return Response.json({ ok: false, reason: read.reason }, { status: 400 });
    return Response.json(take(read.value, match.about));
  }

  if (start) {
    for (const { id, state } of start.members) members.set(id, state);
    for (const { id, state } of start.chats) newChat(id, state);
    const items = [
      ...start.messages.map((message) => ({ ...message, line: null })),
      ...start.chats.flatMap(({ id, lines }) =>
        lines.map((line) => ({ chatId: id, at: line.at, line })),
      ),
    ].sort((a, b) => a.at - b.at);
    items.forEach((item, i) => {
      const chat = chats.get(item.chatId);
      if (!chat) return;
      if (item.line) {
        const { key: id, at } = item.line;
        save(chat, { kind: "line", id, at, line: item.line });
      } else {
        const { from, at, text } = item;
        const id = `made-up-${i}`;
        const sent = { text };
        save(chat, { kind: "message", id, at, from, sent, ...unchanged() });
      }
    });
    // Everything but each chat's newest message has been read.
    for (const chat of chats.values())
      for (const { memberId } of chat.state.people)
        chat.read.set(memberId, chat.items.length - 1);
  }

  return {
    connect,
    behave(change) {
      Object.assign(behavior, change);
      for (const tab of tabs) tab.set(currentState());
    },
    answerCalls(how) {
      calls = how;
    },
    fetch: handle,
    write({ chatId, from, ...sent }) {
      const chat = chats.get(chatId);
      if (!chat) throw new Error("The stand-in has no chat with that id.");
      const id = crypto.randomUUID();
      const at = now();
      save(chat, {
        kind: "message",
        id,
        at,
        from,
        sent: { ...sent, card: true },
        ...unchanged(),
      });
    },
    change(memberId, command) {
      const chat = chats.get(command.chatId);
      const person = chat && personIn(chat, memberId);
      return person ? change(chat, person, command) : "not-found";
    },
    pin(memberId, { chatId, messageId }) {
      const chat = chats.get(chatId);
      const person = chat && personIn(chat, memberId);
      return person ? pin(chat, person, { messageId }) : "not-found";
    },
    tell(memberId, event) {
      for (const tab of tabsOf(memberId)) tab.tell(event);
    },
    held: {
      chat: (id) => chats.get(id)?.state ?? null,
      messageSaying: (chatId, text) =>
        chats
          .get(chatId)
          ?.items.findLast(
            (item) =>
              item.kind === "message" &&
              !isGone(item) &&
              item.sent.text === text,
          )?.id ?? null,
      lines: (id) =>
        (chats.get(id)?.items ?? []).flatMap((item) => {
          if (item.kind !== "line") return [];
          const { line } = item;
          return line.what === "pinned" || line.what === "unpinned"
            ? []
            : [line];
        }),
      member: (id) => members.get(id) ?? null,
      get settings() {
        return settings;
      },
    },
  };
}
