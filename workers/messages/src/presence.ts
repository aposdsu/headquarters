import {
  LIMITS,
  type EventOf,
  type PersonView,
} from "../../../lib/messages/contract.ts";
import type { Chapter } from "./part.ts";
import { isClosed } from "./restoring.ts";
import { unseenChat } from "./unseen.ts";
import { visible, type Visible } from "./visible.ts";

// Who's online, who's typing and how far people have read. All of it is worked
// out from the open connections when it's asked for, so it's right after the
// object has slept, and none of it is written down or logged.
//
// Two people are told of each other only when both have the setting on, neither
// blocked the other, and they share a one-to-one or a chat of up to 20. It's
// decided here for every event, and only a tab showing Messages gets any.
//
// What it costs a chapter of 70 with everyone in one big chat, on a busy day.
// The big chat has none of it, so all of this is for their smaller ones:
// - Requests: "typing" is the only new thing tabs send, about 3,200 a day for
//   1,600 messages. They count 20 to 1, so 160, or 0.2% of what's free.
// - Rows written: none, and no alarm is set.
// - Rows read, measured with 10 tabs showing Messages, for someone in 12 small
//   chats: 70 when they come or go, 75 when their tab is told who's online, 110
//   when it's told who has read in a group of 20, 140 when someone reads there
//   and 40 when they type. With 3,000, 4,500, 3,000, 3,000 and 3,200 of those a
//   day, that's 1.4 million of the 5 million that are free if everyone were as
//   busy as that person. A chat with one other person takes a fifth of that.
// - Sending to tabs is free: one event for each tab that may be told.

type Setting = "show_online" | "show_seen";
type Seen = EventOf<"seen">["seen"];

/** Passed on at most this often from one tab. */
const TYPING_EVERY = 8_000;

const isWatching = (tab: { visible: boolean; messages: boolean }) =>
  tab.visible && tab.messages;

/** The tabs that show Messages, by whose they are. */
function watching({ connections }: Chapter): Map<string, WebSocket[]> {
  const tabs = new Map<string, WebSocket[]>();
  for (const one of connections.all()) {
    const tab = connections.attached(one);
    if (!isWatching(tab)) continue;
    tabs.set(tab.memberId, [...(tabs.get(tab.memberId) ?? []), one]);
  }
  return tabs;
}

/** Whether someone has HQ on screen, in any tab but this one. */
const isOnline = (
  { connections }: Chapter,
  memberId: string,
  besides?: WebSocket,
) =>
  connections
    .of(memberId)
    .some((one) => one !== besides && connections.attached(one).visible);

/** Of these people, those who may be told this about the member, and the member about them. */
function eachOther(
  sql: SqlStorage,
  memberId: string,
  others: Iterable<string>,
  setting: Setting,
): string[] {
  const asked = [...others].filter((id) => id !== memberId);
  if (asked.length === 0) return [];
  const [own] = sql.exec<{ shows: number; blocked: string }>(
    `SELECT ${setting} AS shows, blocked FROM members WHERE id = ?`,
    memberId,
  );
  if (own?.shows !== 1) return [];
  const blocked = new Set(JSON.parse(own.blocked) as string[]);
  return sql
    .exec<{ id: string; blocked: string }>(
      `SELECT id, blocked FROM members
       WHERE id IN (SELECT value FROM json_each(?)) AND ${setting} = 1`,
      JSON.stringify(asked.filter((id) => !blocked.has(id))),
    )
    .toArray()
    .filter((one) => !(JSON.parse(one.blocked) as string[]).includes(memberId))
    .map(({ id }) => id);
}

const SMALL = `(chats.kind = 'direct' OR chats.size <= ${LIMITS.smallGroup})`;

const isSmall = (sql: SqlStorage, chatId: string) =>
  sql.exec(`SELECT 1 FROM chats WHERE id = ? AND ${SMALL}`, chatId).toArray()
    .length > 0;

/**
 * Who's in a chat now. The list saved with it is one row, where asking about
 * each person would be one for each. This never saves it: opening the chat does.
 */
const peopleHere = (
  sql: SqlStorage,
  chatId: string,
  saved: string | null,
): string[] =>
  saved !== null
    ? (JSON.parse(saved) as PersonView[]).map((one) => one.memberId)
    : sql
        .exec<{ member_id: string }>(
          "SELECT member_id FROM seats WHERE chat_id = ? AND here = 1",
          chatId,
        )
        .toArray()
        .map((row) => row.member_id);

/** Who's in this chat now, or nobody when it's too big for any of this. */
function peopleInSmall(sql: SqlStorage, chatId: string): string[] {
  const [chat] = sql.exec<{ people: string | null }>(
    `SELECT people FROM chats WHERE id = ? AND ${SMALL}`,
    chatId,
  );
  return chat ? peopleHere(sql, chatId, chat.people) : [];
}

/**
 * Of these people, those who are in a small chat with this member. A new chat
 * nobody has written in counts only for telling whoever started it: the other
 * person doesn't know of it, and this would give it away.
 */
function inSmallChatWith(
  sql: SqlStorage,
  memberId: string,
  others: readonly string[],
  /** Who's being told: this member of the others, or they of this member. */
  told: "member" | "others",
): string[] {
  const left = new Set(others);
  if (left.size === 0) return [];
  const chats = sql.exec<{
    id: string;
    people: string | null;
    started_by: string | null;
    known: number;
  }>(
    `SELECT chats.id, chats.people, chats.started_by,
       (chats.kind NOT IN ('direct', 'group') OR chats.written = 1
         OR EXISTS (SELECT 1 FROM messages
           WHERE chat_id = chats.id AND kind = 'message')) AS known
     FROM seats JOIN chats ON chats.id = seats.chat_id
     WHERE seats.member_id = ? AND seats.here = 1 AND ${SMALL}`,
    memberId,
  );
  for (const { id: chatId, people, started_by, known } of chats.toArray()) {
    if (left.size === 0) break;
    for (const id of peopleHere(sql, chatId, people))
      if (known === 1 || started_by === (told === "member" ? memberId : id))
        left.delete(id);
  }
  return others.filter((id) => !left.has(id));
}

// ---- Who's online ----

/** Everyone online whom this member may be told of. */
function onlineFor({ sql, connections }: Chapter, memberId: string): string[] {
  const online = connections
    .all()
    .map((one) => connections.attached(one))
    .filter((tab) => tab.visible)
    .map((tab) => tab.memberId);
  const shown = eachOther(sql, memberId, new Set(online), "show_online");
  return inSmallChatWith(sql, memberId, shown, "member").sort();
}

const everyoneOnline = (memberIds: readonly string[]): EventOf<"online"> => ({
  type: "online",
  all: true,
  people: memberIds.map((memberId) => ({ memberId, online: true })),
});

/** Tells those who may know that someone came or went. */
function tellOnline(chapter: Chapter, memberId: string, online: boolean): void {
  const { sql, send } = chapter;
  const tabs = watching(chapter);
  const shown = eachOther(sql, memberId, tabs.keys(), "show_online");
  for (const id of inSmallChatWith(sql, memberId, shown, "others"))
    for (const to of tabs.get(id)!)
      send(to, {
        type: "online",
        all: false,
        people: [{ memberId, online }],
      });
}

/** Tells a tab that shows Messages who's online now. */
export function sayWhosOnline(chapter: Chapter, connection: WebSocket): void {
  const tab = chapter.connections.attached(connection);
  if (isWatching(tab))
    chapter.send(connection, everyoneOnline(onlineFor(chapter, tab.memberId)));
}

/** Keeps whether a tab is on screen and shows Messages, and tells whoever that matters to. */
export function look(
  chapter: Chapter,
  connection: WebSocket,
  now: { visible: boolean; messages: boolean },
): void {
  const before = chapter.connections.attached(connection);
  const { memberId, chatId } = before;
  if (
    now.visible !== before.visible &&
    !isOnline(chapter, memberId, connection)
  )
    tellOnline(chapter, memberId, now.visible);
  if (isWatching(now) && !isWatching(before)) {
    // It was told nothing while it showed something else.
    chapter.send(connection, everyoneOnline(onlineFor(chapter, memberId)));
    if (chatId) saySeen(chapter, connection, chatId);
  }
  chapter.update(connection, now);
}

/** A tab is closing, or has closed. It can be said twice. */
export function gone(chapter: Chapter, connection: WebSocket): void {
  const { memberId, visible: wasVisible } =
    chapter.connections.attached(connection);
  if (!wasVisible) return;
  chapter.update(connection, { visible: false });
  if (!isOnline(chapter, memberId, connection))
    tellOnline(chapter, memberId, false);
}

// ---- Seen ----

/**
 * How far each person in a chat has read, for whoever is asked about: of those
 * they may be told of. The rows are read once for everyone it's asked for.
 */
function readIn({ sql }: Chapter, chatId: string): (memberId: string) => Seen {
  const here = isClosed(sql, chatId) ? [] : peopleInSmall(sql, chatId);
  if (here.length === 0) return () => [];
  const shows = new Set(
    sql
      .exec<{ id: string }>(
        `SELECT id FROM members
         WHERE id IN (SELECT value FROM json_each(?)) AND show_seen = 1`,
        JSON.stringify(here),
      )
      .toArray()
      .map(({ id }) => id),
  );
  const people = new Map(
    here
      .filter((id) => shows.has(id))
      .map((id) => [id, visible(sql, id, chatId)!]),
  );
  const read = [...people.values()].flatMap((place) => {
    // Only what they could read: someone new begins after what came before them,
    // and hasn't seen it.
    const [last] = sql.exec<{ id: string; n: number; sent_at: number }>(
      `SELECT id, n, sent_at FROM messages
       WHERE ${place.where} ORDER BY n DESC LIMIT 1`,
      ...place.values({ before: place.readTo + 1 }),
    );
    return last ? [{ place, last }] : [];
  });
  return (memberId) => {
    const own = people.get(memberId);
    if (!own) return [];
    return read
      .filter(
        ({ place, last }) =>
          place.memberId !== memberId &&
          !own.blocked.has(place.memberId) &&
          !place.blocked.has(memberId) &&
          own.mayRead(last.n, last.sent_at),
      )
      .map(({ place, last }) => ({
        memberId: place.memberId,
        messageId: last.id,
      }));
  };
}

function saySeen(
  chapter: Chapter,
  connection: WebSocket,
  chatId: string,
): void {
  const { memberId } = chapter.connections.attached(connection);
  const seen = readIn(chapter, chatId)(memberId);
  // Also with nobody in it: what the tab had from before is out of date.
  chapter.send(connection, { type: "seen", chatId, seen });
}

/** Tells a tab that has just opened a chat how far the others have read. */
export function saySeenIn(
  chapter: Chapter,
  connection: WebSocket,
  chatId: string,
): void {
  if (isWatching(chapter.connections.attached(connection)))
    saySeen(chapter, connection, chatId);
}

/** Someone read further, which those with the chat on screen see. */
export function tellSeen(
  chapter: Chapter,
  { memberId: reader, chatId }: Visible,
): void {
  const open = [...watching(chapter)]
    .filter(([memberId]) => memberId !== reader)
    .flatMap(([memberId, tabs]) => tabs.map((tab) => ({ memberId, tab })))
    .filter(({ tab }) => chapter.connections.attached(tab).chatId === chatId);
  if (open.length === 0) return;
  const readFor = readIn(chapter, chatId);
  for (const { memberId, tab } of open) {
    const seen = readFor(memberId);
    // Whoever isn't told of them hears nothing at all, or when it came would
    // say that they had just read.
    if (seen.some((one) => one.memberId === reader))
      chapter.send(tab, { type: "seen", chatId, seen });
  }
}

// ---- Typing ----

/**
 * When each tab last had its typing passed on, by chat. In memory only: once
 * the object has slept, one more can go through.
 */
const passedOn = new WeakMap<WebSocket, Map<string, number>>();

/** Tells the others in a chat that someone is typing there. */
export function tellTyping(
  chapter: Chapter,
  connection: WebSocket,
  { memberId, chatId }: Visible,
): void {
  const { sql } = chapter;
  const now = Date.now();
  const last = passedOn.get(connection) ?? new Map<string, number>();
  if (now - (last.get(chatId) ?? -Infinity) < TYPING_EVERY) return;
  passedOn.set(connection, last.set(chatId, now));
  const tabs = watching(chapter);
  const here = peopleInSmall(sql, chatId).filter((id) => tabs.has(id));
  if (here.length === 0) return;
  const unseen = unseenChat(sql, chatId);
  for (const id of eachOther(sql, memberId, here, "show_seen")) {
    if (unseen && unseen.startedBy !== id) continue;
    for (const to of tabs.get(id)!)
      chapter.send(to, { type: "typing", chatId, memberId });
  }
}

// ---- When who may be told changes ----

/** Whether a change to this leaves a chat's people told of each other, or stops it. */
export const mattersIn = (
  sql: SqlStorage,
  chatId: string,
  next: { kind: string; people: readonly { inChat: boolean }[] },
): boolean =>
  next.kind === "direct" ||
  next.people.filter((one) => one.inChat).length <= LIMITS.smallGroup ||
  isSmall(sql, chatId);

/** Whether a member's new state changes whom they're told of, or who's told of them. */
export function mattersFor(
  sql: SqlStorage,
  memberId: string,
  next: { showSeen: boolean; showOnline: boolean; blocked: readonly string[] },
): boolean {
  const [now] = sql.exec<{
    show_seen: number;
    show_online: number;
    blocked: string;
  }>(
    "SELECT show_seen, show_online, blocked FROM members WHERE id = ?",
    memberId,
  );
  return (
    !now ||
    (now.show_seen === 1) !== next.showSeen ||
    (now.show_online === 1) !== next.showOnline ||
    now.blocked !== JSON.stringify(next.blocked)
  );
}

/**
 * Makes a change to a setting, a block or who's in a chat, and tells each tab
 * what's different on it since. One where nothing is hears nothing, so a change
 * of someone it isn't told of doesn't show.
 */
export function tellDifference(
  chapter: Chapter,
  change: () => void,
  /** The only people it can matter to, when that's known. */
  among?: ReadonlySet<string>,
): void {
  const onTabs = () => {
    const chats = new Map<string, ReturnType<typeof readIn>>();
    const readFor = (chatId: string) => {
      const known = chats.get(chatId) ?? readIn(chapter, chatId);
      chats.set(chatId, known);
      return known;
    };
    return [...watching(chapter)]
      .filter(([memberId]) => !among || among.has(memberId))
      .flatMap(([memberId, tabs]) => {
        const online = onlineFor(chapter, memberId);
        return tabs.map((tab) => {
          const { chatId } = chapter.connections.attached(tab);
          const seen = chatId ? readFor(chatId)(memberId) : [];
          return { tab, online, chatId, seen };
        });
      });
  };
  const differs = (a: unknown, b: unknown) =>
    JSON.stringify(a) !== JSON.stringify(b);
  const before = new Map(onTabs().map((one) => [one.tab, one]));
  change();
  for (const { tab, online, chatId, seen } of onTabs()) {
    const was = before.get(tab)!;
    if (differs(online, was.online)) chapter.send(tab, everyoneOnline(online));
    if (chatId && differs(seen, was.seen))
      chapter.send(tab, { type: "seen", chatId, seen });
  }
}
