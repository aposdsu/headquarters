import type {
  Command,
  Connection,
  ConnectionState,
  EventOf,
  MessagesEvent,
} from "@/lib/messages/contract";
import type { ChatItem, ChatView, PersonView } from "@/lib/messages/shapes";
import { quoteOf } from "@/lib/messages/quote";
import type { Typed } from "@/lib/messages/drafts";
import { outlineOf } from "../files/known";
import {
  type Asked,
  NOWHERE,
  type Only,
  type Opened,
  type Room,
  START,
  type SendExtras,
  type State,
  type Unsent,
  pickedInDrafts,
} from "./model-state.ts";
import { belongs, counts, isNew, without } from "./chat-counts.ts";
import {
  ASK_AGAIN_MS,
  FEW_CHATS,
  GIVE_UP_MS,
  RECONNECTING_MS,
  SLOW_MS,
} from "./model-timing.ts";
import { asSent, inOrder, withQuote } from "./outgoing-message.ts";

export type MessagesModel = ReturnType<typeof createModel>;

export function createModel({
  now = Date.now,
  timeZone = "UTC",
}: { now?: () => number; timeZone?: string } = {}) {
  let state = START;
  let connection: Connection | null = null;
  /** The member looking, known before the list says so. */
  let me = "";
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(event: MessagesEvent) => void>();
  let stopListening: (() => void)[] = [];
  let stopKeeping = () => {};

  /** The newest "list" and "open", which the connection may answer again. */
  let listing = { id: "", first: true };
  let opened: Opened | null = null;
  const asking = new Map<string, (answer: MessagesEvent | null) => void>();
  /** Which unsent message each "send" was for. */
  const sends = new Map<string, string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>[]>();
  /** When the first mute ends, and the last one the list was asked for again at. */
  let muteEnds: number | null = null;
  let askedAt: number | null = null;
  /** Chats with news that the list left out: asking again wouldn't show them. */
  const askedAbout = new Set<string>();

  function set(change: Partial<State>) {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  }
  /** Changes a chat this tab knows, and the counts with it. */
  function setChat(chat: ChatView) {
    const before = state.chats[chat.chatId];
    const after = (was: number, is: (one: ChatView) => boolean) =>
      Math.max(0, was + (before ? Number(is(chat)) - Number(is(before)) : 0));
    const { unread, list } = state;
    set({
      chats: { ...state.chats, [chat.chatId]: chat },
      unread: unread === null ? null : after(unread, counts),
      list: {
        ...list,
        archived: after(list.archived, ({ you }) => you.archived),
        archivedUnread: after(
          list.archivedUnread,
          (one) => one.you.archived && isNew(one),
        ),
      },
    });
    waitForMutes();
  }

  /**
   * Nothing is sent when a mute ends, so the tab asks for its list again then:
   * only the service knows of chats this tab hasn't listed.
   */
  function waitForMutes() {
    const ends = Object.values(state.chats).flatMap(({ you }) =>
      typeof you.mutedUntil === "number" ? [you.mutedUntil] : [],
    );
    if (muteEnds !== null) ends.push(muteEnds);
    if (ends.length === 0) return clearTimers("mutes");
    const first = Math.min(...ends);
    // Asked once already for this one, by a clock ahead of the service's.
    const again = first === askedAt ? ASK_AGAIN_MS : 0;
    after("mutes", [
      [Math.max(first - now() + 1_000, again), () => mutesEnded(first)],
    ]);
  }
  function mutesEnded(first: number) {
    askedAt = first;
    muteEnds = null;
    for (const chat of Object.values(state.chats)) {
      const { mutedUntil } = chat.you;
      if (typeof mutedUntil === "number" && mutedUntil <= now())
        setChat({ ...chat, you: { ...chat.you, mutedUntil: null } });
    }
    if (state.connection.is === "open") loadList();
  }
  const setList = (change: Partial<State["list"]>) =>
    set({ list: { ...state.list, ...change } });
  function setRoom(chatId: string, change: Partial<Room>) {
    const room = { ...(state.rooms[chatId] ?? NOWHERE), ...change };
    set({ rooms: { ...state.rooms, [chatId]: room } });
  }

  function clearTimers(what: string) {
    timers.get(what)?.forEach(clearTimeout);
    timers.delete(what);
  }
  /** Runs each of these after its time, unless what it's about is settled first. */
  function after(what: string, steps: readonly [number, () => void][]) {
    clearTimers(what);
    timers.set(
      what,
      steps.map(([ms, run]) => setTimeout(run, ms)),
    );
  }

  const newId = () => crypto.randomUUID();

  // ---- The list ----

  function askForList(first: boolean) {
    const { only, search, ids } = state.list;
    const id = newId();
    listing = { id, first };
    const last = first ? undefined : inOrder([...ids], state.chats).at(-1);
    connection?.send({
      type: "list",
      requestId: id,
      ...(last && { after: last }),
      ...(only && { only }),
      ...(search && { search }),
    });
  }

  /** Loads the first chats, with skeletons only when there's nothing to show yet. */
  function loadList({ fresh = false } = {}) {
    if (fresh || state.list.load !== "ready") {
      setList({ load: "loading", loadingMore: false });
      after("list", [
        [SLOW_MS, () => setList({ load: "slow" })],
        [GIVE_UP_MS, () => setList({ load: "failed" })],
      ]);
    }
    askForList(true);
  }

  /**
   * What this tab knows, without what its member deleted for themselves on
   * another device while this one was asleep and heard nothing of it.
   */
  function withoutCleared(cleared: NonNullable<EventOf<"list">["cleared"]>) {
    const chats = { ...state.chats };
    const rooms = { ...state.rooms };
    for (const { chatId, upTo } of cleared) {
      const chat = chats[chatId];
      if (chat?.last && chat.last.n <= upTo)
        chats[chatId] = {
          ...chat,
          last: null,
          you: {
            ...chat.you,
            unread: 0,
            markedUnread: false,
            mentionedBy: null,
            mentionedIn: null,
            pinnedAt: null,
            archived: false,
            deleted: true,
          },
        };
      const room = rooms[chatId];
      if (!room?.items.some((item) => item.n <= upTo)) continue;
      const items = room.items.filter((item) => item.n > upTo);
      if (opened?.chatId === chatId)
        rooms[chatId] = { ...room, items, older: "none" };
      else delete rooms[chatId];
    }
    return { chats, rooms };
  }

  function onList(event: EventOf<"list">) {
    if (event.requestId !== listing.id) return;
    clearTimers("list");
    const { chats, rooms } = withoutCleared(event.cleared ?? []);
    for (const chat of event.chats) chats[chat.chatId] = chat;
    const ids = new Set(event.chats.map((chat) => chat.chatId));
    const last = event.chats.at(-1);
    // The first page again, after a reconnection: what came after it stays,
    // unless one of those was deleted meanwhile. It may have news and be
    // anywhere on the list since, so the rest is asked for again when it's
    // scrolled to.
    const again =
      listing.first &&
      state.list.load === "ready" &&
      event.more &&
      ![...state.list.ids].some((id) => chats[id]!.you.deleted);
    for (const id of state.list.ids) {
      if (!listing.first) ids.add(id);
      else if (again && last && chats[id]!.movedAt < last.movedAt) ids.add(id);
    }
    const all = !state.list.only && !state.list.search;
    for (const id of ids) askedAbout.delete(id);
    muteEnds = event.muteEnds ?? null;
    set({
      chats,
      rooms,
      you: event.you,
      unread: event.unread,
      looksUntil: null,
      list: {
        ...state.list,
        load: "ready",
        ids,
        more: event.more,
        loadingMore: false,
        asking: false,
        many: all ? ids.size > FEW_CHATS : state.list.many,
        archived: event.archived,
        archivedUnread: event.archivedUnread,
      },
    });
    waitForMutes();
  }

  // ---- A chat ----

  function openChat(chatId: string, around?: string) {
    const id = newId();
    opened = { id, chatId, around };
    if (state.rooms[chatId]?.load !== "ready") {
      setRoom(chatId, { load: "loading" });
      after(`chat:${chatId}`, [
        [SLOW_MS, () => setRoom(chatId, { load: "slow" })],
        [GIVE_UP_MS, () => setRoom(chatId, { load: "failed" })],
      ]);
    }
    connection?.send({
      type: "open",
      requestId: id,
      chatId,
      ...(around && { around }),
    });
  }

  /** Whether what's loaded of a chat is from further back than its newest. */
  const isBack = (chatId: string) =>
    (state.rooms[chatId]?.newer ?? "none") !== "none";

  /** Loads the open chat again, at the same place in it. */
  function openAgain() {
    if (!opened) return;
    const { chatId, around } = opened;
    openChat(chatId, isBack(chatId) ? around : undefined);
  }

  /**
   * Goes to a message in the open chat and outlines it, loading what's around
   * it when it isn't here. Answers whether it could.
   */
  async function goTo(chatId: string, messageId: string): Promise<boolean> {
    const room = state.rooms[chatId];
    if (!room || opened?.chatId !== chatId) return false;
    if (room.items.some((item) => item.id === messageId)) {
      goesTo(chatId, messageId);
      return true;
    }
    if (state.connection.is !== "open") return false;
    const before = opened;
    openChat(chatId, messageId);
    const { id } = opened;
    const answer = await answerTo(id);
    if (answer?.type === "chat") return true;
    if (opened?.id !== id) return false;
    // What was here is here still, wherever in it the reader is.
    if (before.answered && state.rooms[chatId]?.load === "ready")
      opened = { ...before, replaced: true };
    else openChat(chatId, isBack(chatId) ? before.around : undefined);
    return false;
  }

  /**
   * Takes the outline away, and loads the newest messages when they aren't here,
   * which then goes to them.
   */
  function goToNewest(chatId: string) {
    const room = state.rooms[chatId];
    if (isBack(chatId)) openChat(chatId);
    else if (room?.goesTo.id)
      setRoom(chatId, { goesTo: { ...room.goesTo, id: null } });
  }

  function goesTo(chatId: string, id: string | null) {
    const { turn } = (state.rooms[chatId] ?? NOWHERE).goesTo;
    setRoom(chatId, { goesTo: { id, turn: turn + 1 } });
  }

  function onChat(event: EventOf<"chat">) {
    const { chat } = event;
    if (event.requestId !== opened?.id) return;
    clearTimers(`chat:${chat.chatId}`);
    const before = state.rooms[chat.chatId] ?? NOWHERE;
    const { around, answered } = opened;
    opened.answered = true;
    const moves = around ? !answered : before.newer !== "none";
    set({
      looksUntil: null,
      chats: { ...state.chats, [chat.chatId]: chat },
      unsent: withoutSent(event.items),
    });
    setRoom(chat.chatId, {
      load: "ready",
      people: event.people,
      items: event.items,
      older: event.older ? "more" : "none",
      newer: event.newer ? "more" : "none",
      ...(moves && {
        goesTo: { id: around ?? null, turn: before.goesTo.turn + 1 },
      }),
      hidden: event.hidden,
      // Coming back after a break doesn't take the line away. Going to the newest
      // from further back does, or it would stop at an old one.
      newFrom:
        event.firstUnread ??
        (before.load === "ready" && before.newer === "none"
          ? before.newFrom
          : null),
    });
  }

  async function loadOlder(chatId: string) {
    const room = state.rooms[chatId];
    const before = room?.items[0]?.id;
    if (!before || room.older === "loading" || room.older === "none") return;
    setRoom(chatId, { older: "loading" });
    const answer = await ask({ type: "older", chatId, before });
    const now = state.rooms[chatId];
    // Opened again meanwhile, so what was asked for no longer goes above it.
    if (now?.items[0]?.id !== before) return;
    if (answer?.type !== "page") return setRoom(chatId, { older: "failed" });
    setRoom(chatId, {
      items: [...answer.items, ...now.items],
      older: answer.more ? "more" : "none",
      hidden: answer.hidden,
    });
  }

  async function loadNewer(chatId: string) {
    const room = state.rooms[chatId];
    const after = room?.items.at(-1)?.id;
    if (!after || room.newer === "loading" || room.newer === "none") return;
    setRoom(chatId, { newer: "loading" });
    const answer = await ask({ type: "newer", chatId, after });
    const now = state.rooms[chatId];
    if (now?.items.at(-1)?.id !== after) return;
    if (answer?.type !== "page") return setRoom(chatId, { newer: "failed" });
    set({ unsent: withoutSent(answer.items) });
    setRoom(chatId, {
      items: [...now.items, ...answer.items],
      newer: answer.more ? "more" : "none",
    });
  }

  // ---- What arrives by itself ----

  /** The unsent messages, without those that are in the chat now. */
  function withoutSent(items: readonly ChatItem[]): readonly Unsent[] {
    const there = new Set(items.map((item) => item.id));
    if (!state.unsent.some((one) => there.has(one.id))) return state.unsent;
    for (const one of state.unsent)
      if (there.has(one.id)) clearTimers(`send:${one.id}`);
    return state.unsent.filter((one) => !there.has(one.id));
  }

  function onMessage(item: ChatItem) {
    const { chatId } = item;
    const room = state.rooms[chatId];
    const chat = state.chats[chatId];
    const known = room?.items.some((one) => one.id === item.id);
    // What's further back than the newest has a gap before this one.
    if (room?.load === "ready" && (known || room.newer === "none")) {
      const items = known
        ? room.items.map((one) => (one.id === item.id ? item : one))
        : [...room.items, item].sort((a, b) => a.n - b.n);
      setRoom(chatId, { items });
    }
    set({ unsent: withoutSent([item]) });
    if (!chat) {
      // One this tab hasn't listed: only the service knows what it's called.
      // Once: one that's archived and muted stays off the list however much
      // is written there.
      if (state.list.load === "ready" && !askedAbout.has(chatId)) {
        askedAbout.add(chatId);
        loadList();
      }
      return;
    }
    const fromOther = item.kind === "message" && item.from !== me;
    const isNews = item.n > (chat.last?.n ?? 0);
    const next: ChatView = { ...chat };
    if (item.kind === "message" && isNews) {
      next.last = item;
      next.movedAt = item.at;
      // Someone writing brings it back from Archived, unless it's muted, and
      // back at all when they had deleted it.
      if (!item.hidden)
        next.you = {
          ...chat.you,
          unread: chat.you.unread + (fromOther ? 1 : 0),
          archived: chat.you.archived && chat.you.mutedUntil !== null,
          deleted: undefined,
          // The first one that isn't read stays the one it says.
          ...(fromOther &&
            chat.you.mentionedBy === null &&
            item.mentions.some((one) => one.memberId === me) && {
              mentionedBy: item.from,
              mentionedIn: item.id,
            }),
        };
    } else if (item.kind === "line" && chat.last?.kind !== "message") {
      next.last = item;
    }
    setChat(next);
    listIfItBelongs(next);
  }

  /** Puts a chat on the list as it's filtered now. */
  function listIfItBelongs(chat: ChatView) {
    const { only, search, ids } = state.list;
    if (!search && belongs(chat, only) && !ids.has(chat.chatId))
      setList({ ids: new Set([...ids, chat.chatId]) });
  }

  function onChanged(event: EventOf<"changed">) {
    const { chatId, messages, chat, people } = event;
    const room = state.rooms[chatId];
    const changed = new Map(messages.map((m) => [m.id, m]));
    if (room && (messages.length > 0 || people)) {
      setRoom(chatId, {
        items: room.items.map((item) =>
          withQuote(changed.get(item.id) ?? item, changed),
        ),
        ...(people && { people }),
      });
    }
    const before = state.chats[chatId];
    if (!chat) {
      const last = before?.last && changed.get(before.last.id);
      const pinned = before?.pinned && changed.get(before.pinned.messageId);
      if (before && (last || pinned))
        setChat({
          ...before,
          ...(last && { last }),
          ...(pinned && { pinned: quoteOf(pinned) }),
        });
      return;
    }
    setChat(chat);
    // Only the service knows whether one this tab hasn't met was counted.
    if (!before && state.unread !== null) loadList();
    // Deleted for this member, on whichever device: nothing older stays here.
    if (chat.you.deleted && !before?.you.deleted) {
      set({ rooms: without(state.rooms, chatId) });
      if (opened?.chatId === chatId) openChat(chatId);
    }
    // Someone who's back missed what was said until the service knew they were,
    // so it's asked for again.
    if (before && !before.you.inChat && chat.you.inChat) {
      if (opened?.chatId === chatId) openChat(chatId);
      if (state.list.ids.has(chatId)) loadList();
    }
    listIfItBelongs(chat);
  }

  /** It's true in every chat, so an open one closes its box at once. */
  function onYou(you: EventOf<"you">["you"]) {
    const { maySend } = you;
    const blocked = new Set(state.you?.blocked);
    const blocksChanged =
      state.you !== null &&
      (blocked.size !== you.blocked.length ||
        you.blocked.some((id) => !blocked.has(id)));
    const chats = Object.fromEntries(
      Object.entries(state.chats).map(([id, chat]) => [
        id,
        { ...chat, you: { ...chat.you, maySend } },
      ]),
    );
    set({ you, chats });
    // What's kept out of sight changed, in the chats and in what the list says
    // of them, and only the service knows how.
    if (blocksChanged) {
      openAgain();
      loadList();
    }
  }

  function onSent(event: EventOf<"sent">) {
    const { requestId, chatId, messageId, n, at, message } = event;
    sends.delete(requestId);
    const one = state.unsent.find((unsent) => unsent.id === messageId);
    if (!one) return;
    // The tab that sent it gets only this answer, so it draws the message from
    // what it sent, unless it's there already and has changed since.
    const { items } = state.rooms[chatId] ?? NOWHERE;
    onMessage(message ?? asSent(one, me, items, { n, at }));
    // It answers one that isn't loaded here, so only the service can quote it.
    const { replyTo } = one.extras;
    if (
      replyTo &&
      !message &&
      opened?.chatId === chatId &&
      opened.answered &&
      !items.some((item) => item.id === replyTo)
    )
      openAgain();
    // Writing in the chat on screen reads it. Any other keeps what's new.
    const chat = state.chats[chatId];
    if (!chat || opened?.chatId !== chatId) return;
    const you = {
      ...chat.you,
      unread: 0,
      markedUnread: false,
      mentionedBy: null,
      mentionedIn: null,
    };
    setChat({ ...chat, you });
  }

  /** When the day's openings are back: asks again for what was refused. */
  function openedAgain() {
    set({ looksUntil: null });
    if (state.list.load === "failed") loadList({ fresh: true });
    const chatId = opened?.chatId;
    if (chatId && state.rooms[chatId]?.load === "failed")
      openChat(chatId, opened?.around);
  }

  function onRefused(event: EventOf<"refused">) {
    const { requestId, why, until } = event;
    if (requestId === null) return;
    if (why === "too-fast" && until !== undefined) {
      set({ looksUntil: until });
      // Never sooner than a minute: a member's clock can be ahead of the
      // service's, and asking again at once would be refused the same way.
      const wait = Math.max(until - now() + 1_000, ASK_AGAIN_MS);
      after("looks", [[wait, openedAgain]]);
    }
    if (requestId === listing.id) {
      clearTimers("list");
      if (listing.first && state.list.load !== "ready")
        setList({ load: "failed" });
      else setList({ loadingMore: false, asking: false });
    } else if (requestId === opened?.id) {
      const { chatId } = opened;
      clearTimers(`chat:${chatId}`);
      // Even when it was here already: it loads again once it's open.
      if (why === "not-found" || why === "closed")
        setRoom(chatId, { load: why });
      else if (state.rooms[chatId]?.load !== "ready")
        setRoom(chatId, { load: "failed" });
    }
    const messageId = sends.get(requestId);
    const one = state.unsent.find((unsent) => unsent.id === messageId);
    sends.delete(requestId);
    if (!one) return;
    setUnsent(one.id, "failed");
    set({ refused: { ...state.refused, [one.chatId]: { why, until } } });
  }

  function onEvent(event: MessagesEvent) {
    switch (event.type) {
      case "list":
        onList(event);
        break;
      case "chat":
        onChat(event);
        break;
      case "message":
        onMessage(event.item);
        break;
      case "changed":
        onChanged(event);
        break;
      case "you":
        onYou(event.you);
        break;
      case "sent":
        onSent(event);
        break;
      case "refused":
        onRefused(event);
        break;
    }
    if ("requestId" in event && event.requestId !== null) {
      asking.get(event.requestId)?.(event);
    }
    for (const listener of eventListeners) listener(event);
  }

  function onConnection(next: ConnectionState) {
    const was = state.connection.is;
    clearTimers("trouble");
    set({
      connection: next,
      trouble:
        next.is === "offline"
          ? "offline"
          : next.is === "stopped"
            ? "lost"
            : next.is === "reconnecting" && state.trouble === "reconnecting"
              ? "reconnecting"
              : null,
    });
    if (next.is === "reconnecting") {
      after("trouble", [
        [RECONNECTING_MS, () => set({ trouble: "reconnecting" })],
      ]);
    }
    if (was === "open" && next.is !== "open") {
      // What was on its way may never have arrived, so it waits with whatever
      // is written from now on.
      for (const one of state.unsent)
        if (one.state === "sending") waitForConnection(one.id);
    }
    if (next.is !== "open" || was === "open") return;
    sendUnanswered();
    // The connection asks for the last list again by itself, which is no use
    // when that was a later part of it.
    if (!listing.first) askForList(true);
    // It asks for the same place in a chat again too, which is no use once the
    // reader is back at the newest.
    if (
      opened?.around &&
      state.rooms[opened.chatId]?.load === "ready" &&
      state.rooms[opened.chatId]?.newer === "none"
    )
      openChat(opened.chatId);
    else if (opened?.replaced) {
      // It asked for the place there was no going to.
      const { id, chatId, around } = opened;
      delete opened.replaced;
      connection?.send({
        type: "open",
        requestId: id,
        chatId,
        ...(around && { around }),
      });
    }
  }

  // ---- Sending ----

  const setUnsent = (id: string, to: Unsent["state"]) =>
    set({
      unsent: state.unsent.map((one) =>
        one.id === id ? { ...one, state: to } : one,
      ),
    });

  function waitForAnswer(id: string) {
    setUnsent(id, "sending");
    after(`send:${id}`, [[GIVE_UP_MS, () => setUnsent(id, "failed")]]);
  }

  function waitForConnection(id: string) {
    clearTimers(`send:${id}`);
    setUnsent(id, "waiting");
  }

  /**
   * Sends everything the service hasn't answered, in the order it was written.
   * Nothing else sends a message again: everyone in the chat sees them in the
   * order they reach the service, for good.
   */
  function sendUnanswered() {
    for (const one of state.unsent) if (one.state !== "failed") deliver(one.id);
  }

  /**
   * Sends one, or sends it again: its id is the same, so it's never there twice.
   * Until there's a connection it waits here and isn't handed over, because the
   * connection doesn't know what was written before it.
   */
  function deliver(id: string) {
    const one = state.unsent.find((unsent) => unsent.id === id);
    if (!one || !connection) return;
    const { is } = connection.state;
    if (is === "paused" || is === "stopped") return setUnsent(id, "failed");
    if (is !== "open") return waitForConnection(id);
    const requestId = newId();
    sends.set(requestId, id);
    const how = connection.send({
      type: "send",
      requestId,
      chatId: one.chatId,
      messageId: id,
      text: one.text,
      ...one.extras,
    });
    if (how === "sent") waitForAnswer(id);
    else if (how === "waiting") waitForConnection(id);
    else setUnsent(id, "failed");
  }

  /** What a command is answered, or null when no answer comes. */
  function answerTo(requestId: string): Promise<MessagesEvent | null> {
    return new Promise((resolve) => {
      const settle = (answer: MessagesEvent | null) => {
        clearTimeout(timer);
        asking.delete(requestId);
        resolve(answer);
      };
      const timer = setTimeout(() => settle(null), GIVE_UP_MS);
      asking.set(requestId, settle);
    });
  }

  /** Asks the service something. Null when it couldn't be asked, or didn't answer. */
  function ask(command: Asked): Promise<MessagesEvent | null> {
    const requestId = newId();
    const answer = answerTo(requestId);
    const how = connection?.send({ ...command, requestId } as Command);
    if (how !== "sent") asking.get(requestId)?.(null);
    return answer;
  }

  return {
    get state() {
      return state;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Everything the service sends, for a part that has events of its own. */
    onEvent(listener: (event: MessagesEvent) => void) {
      eventListeners.add(listener);
      return () => void eventListeners.delete(listener);
    },

    /**
     * Brings back what was typed and not sent, and keeps it from now on. Call it
     * before `start`, which sends what was waiting.
     */
    keepTyped({
      read,
      keep,
    }: {
      read: () => Typed;
      keep: (typed: Typed) => void;
    }) {
      let { drafts, unsent, picked = START.picked } = read();
      set({ drafts, unsent, picked });
      stopKeeping = this.subscribe(() => {
        if (
          state.drafts === drafts &&
          state.unsent === unsent &&
          state.picked === picked
        )
          return;
        ({ drafts, unsent, picked } = state);
        const named = pickedInDrafts(state);
        keep({ drafts, unsent, ...(named && { picked: named }) });
      });
    },
    /** The chapter's time zone, for the times its limits start again. */
    timeZone,
    /** Starts with this member's connection, or with none when there's no service to reach. */
    start(to: Connection | null, memberId = "") {
      connection = to;
      me = memberId;
      if (!to) {
        for (const one of state.unsent) setUnsent(one.id, "failed");
        onConnection({ is: "stopped" });
        setList({ load: "failed" });
        if (opened) setRoom(opened.chatId, { load: "failed" });
        return;
      }
      stopListening = [to.onEvent(onEvent), to.onState(onConnection)];
      // As if it had just opened, when another use of it already has.
      state = { ...state, connection: START.connection };
      onConnection(to.state);
      loadList();
      if (opened) openChat(opened.chatId);
      // Written before the page was left or loaded again, or before there was a
      // connection.
      if (to.state.is !== "open") sendUnanswered();
    },
    stop() {
      for (const stop of stopListening) stop();
      stopListening = [];
      stopKeeping();
      for (const what of [...timers.keys()]) clearTimers(what);
      connection?.close();
      connection = null;
    },
    /** After "Couldn't reconnect." */
    reconnect: () => connection?.retry(),

    ask,
    /**
     * Keeps something of a part's own, such as the message being edited, and
     * draws the page again. Read it with `model.state.kept[name]`.
     */
    keep: (name: string, value: unknown) =>
      set({ kept: { ...state.kept, [name]: value } }),
    /** Where a photo or file is, from the path the service gave for it. */
    fileUrl: (path: string) =>
      path.startsWith("/") ? (connection?.address ?? "") + path : path,

    retryList() {
      if (state.connection.is === "stopped") connection?.retry();
      loadList({ fresh: true });
    },
    show(change: { only?: Only; search?: string }) {
      setList({ ...change, asking: true });
      loadList();
    },
    loadMore() {
      const { load, more, loadingMore } = state.list;
      if (load !== "ready" || !more || loadingMore) return;
      if (state.connection.is !== "open") return;
      setList({ loadingMore: true });
      askForList(false);
    },

    /** Puts a chat on screen, or none. */
    open(chatId: string | null) {
      if (chatId) {
        // A new visit starts at what's new, wherever the last one went.
        if (state.rooms[chatId]?.goesTo.id) goesTo(chatId, null);
        return openChat(chatId);
      }
      if (!opened) return;
      opened = null;
      connection?.send({ type: "leave", requestId: newId() });
    },
    loadOlder,
    loadNewer,
    goTo,
    goToNewest,
    /** Puts the "New" line above this message, unless it's there already. */
    markNew(chatId: string, messageId: string) {
      if (!state.rooms[chatId]?.newFrom)
        setRoom(chatId, { newFrom: messageId });
    },
    read(chatId: string, upTo: string) {
      connection?.send({ type: "read", requestId: newId(), chatId, upTo });
    },

    send(chatId: string, text: string, extras: SendExtras = {}) {
      const id = newId();
      const one: Unsent = {
        id,
        chatId,
        text,
        extras,
        ...(extras.files?.length && { files: extras.files.flatMap(outlineOf) }),
        at: now(),
        state: "sending",
      };
      set({
        unsent: [...state.unsent, one],
        refused: without(state.refused, chatId),
      });
      deliver(id);
      // Written from further back, it's seen among the newest.
      if (opened?.chatId === chatId && isBack(chatId)) openChat(chatId);
    },
    sendAgain: deliver,
    /** Takes away one that was never sent. Answers how to put it back. */
    deleteUnsent(id: string): () => void {
      const at = state.unsent.findIndex((one) => one.id === id);
      const one = state.unsent[at];
      if (!one) return () => {};
      clearTimers(`send:${id}`);
      set({ unsent: state.unsent.filter((other) => other.id !== id) });
      return () => set({ unsent: state.unsent.toSpliced(at, 0, one) });
    },
    /** Remembers whom they picked for a name, which may be someone else's too. */
    pick(chatId: string, { memberId, name }: PersonView) {
      const names = { ...state.picked[chatId], [name]: memberId };
      set({ picked: { ...state.picked, [chatId]: names } });
    },
    setDraft(chatId: string, text: string) {
      const drafts = without(state.drafts, chatId);
      const until = state.refused[chatId]?.until;
      // A day's limit still holds, whatever is typed next.
      const holds = until !== undefined && until > now();
      set({
        drafts: text ? { ...drafts, [chatId]: text } : drafts,
        refused: holds ? state.refused : without(state.refused, chatId),
      });
    },
  };
}
