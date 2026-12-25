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
// - Requests: tabs send "typing" about 3,200 times for 1,600 messages, and say
//   6,000 times that they're hidden or shown again, twice for each of 1,500
//   connections. They count 20 to 1, so 460, or 0.5% of what's free.
// - Rows written: none, and no alarm is set. The limits count what tabs ask to
//   see, which writes a row for every 25 and when someone's last tab closes.
// - Rows read, measured with 10 tabs showing Messages, for someone in 12 small
//   chats: 70 when they come or go, 70 when their tab is told who's online, 60
//   when it's told who has read in a group of 20, 20 when someone reads there
//   and 40 when they type. With hiding and showing a tab, there are 9,000,
//   7,500, 6,000, 3,000 and 3,200 of those a day. That's 1.7 million of the 5
//   million that are free if everyone were as busy as that person. Reading and
//   typing in a chat with one other person take a third of that at most.
// - Sending to tabs is free: one event for each tab that may be told.

type Setting = "show_online" | "show_seen";
type Seen = EventOf<"seen">["seen"];

/** Passed on at most this often from one person in a chat. */
const TYPING_EVERY = 8_000;

/** Whether a tab puts its member online: it's on screen, and others were told. */
const isShown = (tab: { visible: boolean; untold?: boolean }) =>
  tab.visible && !tab.untold;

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
    .some((one) => one !== besides && isShown(connections.attached(one)));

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
    .filter(isShown)
    .map((tab) => tab.memberId);
  // Those it shares a small chat with first: they're few, and each one asked
  // about after that is a row read.
  const near = inSmallChatWith(sql, memberId, [...new Set(online)], "member");
  return eachOther(sql, memberId, near, "show_online").sort();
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
  // As above: the few in a small chat with them first, then their settings.
  const near = inSmallChatWith(sql, memberId, [...tabs.keys()], "others");
  for (const id of eachOther(sql, memberId, near, "show_online"))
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
  const mayLook = chapter.mayLook(memberId);
  // Someone who was shown as online still goes, which happens once for a tab.
  const untold = now.visible && !isShown(before) && !mayLook;
  const comes = isShown({ ...now, untold });
  if (comes !== isShown(before) && !isOnline(chapter, memberId, connection))
    tellOnline(chapter, memberId, comes);
  if (mayLook && isWatching(now) && (!isWatching(before) || before.untold)) {
    // It was told nothing while it showed something else.
    chapter.send(connection, everyoneOnline(onlineFor(chapter, memberId)));
    if (chatId) saySeen(chapter, connection, chatId);
  }
  chapter.update(connection, { ...now, untold });
}

/** A tab is closing, or has closed. It can be said twice. */
export function gone(chapter: Chapter, connection: WebSocket): void {
  const before = chapter.connections.attached(connection);
  const { memberId } = before;
  if (!before.visible) return;
  chapter.update(connection, { visible: false });
  if (isShown(before) && !isOnline(chapter, memberId, connection))
    tellOnline(chapter, memberId, false);
}

// ---- Seen ----

type Read = { id: string; n: number; sent_at: number };

/** The last message someone has read, as others are told of it. */
function lastRead(sql: SqlStorage, place: Visible): Read | undefined {
  // Only what they could read: someone new begins after what came before them,
  // and hasn't seen it. Deleting the chat for themselves changes nothing here,
  // or the others could tell.
  const [last] = sql.exec<Read>(
    `SELECT id, n, sent_at FROM messages
     WHERE ${place.where} ORDER BY n DESC LIMIT 1`,
    ...place.values({ before: place.readTo + 1, cleared: true }),
  );
  return last;
}

/** Whether someone in a small chat may be told that another there has read this. */
const mayKnow = (to: Visible, reader: Visible, last: Read): boolean =>
  to.memberId !== reader.memberId &&
  to.showsSeen &&
  reader.showsSeen &&
  !to.blocked.has(reader.memberId) &&
  !reader.blocked.has(to.memberId) &&
  to.mayRead(last.n, last.sent_at);

/**
 * How far each person in a chat has read, for whoever is asked about: of those
 * they may be told of. The rows are read once for everyone it's asked for.
 */
function readIn({ sql }: Chapter, chatId: string): (memberId: string) => Seen {
  const here = isClosed(sql, chatId) ? [] : peopleInSmall(sql, chatId);
  const people = new Map(
    here.map((id) => [id, visible(sql, id, chatId)!] as const),
  );
  const read = [...people.values()].flatMap((place) => {
    const last = place.showsSeen && lastRead(sql, place);
    return last ? [{ place, last }] : [];
  });
  return (memberId) => {
    const own = people.get(memberId);
    if (!own) return [];
    return read
      .filter(({ place, last }) => mayKnow(own, place, last))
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
  chapter.send(connection, { type: "seen", chatId, all: true, seen });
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

/** Someone read further, which those with the chat on screen are told. */
export function tellSeen(
  { sql, connections, send }: Chapter,
  /** Their place, with how far they've read now. */
  reader: Visible,
): void {
  const { memberId, chatId } = reader;
  // Whoever isn't told of them hears nothing at all, or when it came would say
  // that they had just read.
  if (!reader.showsSeen || !reader.seat.inChat) return;
  const open = connections.all().filter((one) => {
    const tab = connections.attached(one);
    return (
      isWatching(tab) && tab.chatId === chatId && tab.memberId !== memberId
    );
  });
  if (open.length === 0 || !isSmall(sql, chatId)) return;
  const last = lastRead(sql, reader);
  if (!last) return;
  const told = new Set(
    [...new Set(open.map((one) => connections.attached(one).memberId))].filter(
      (id) => {
        const to = visible(sql, id, chatId);
        return to?.seat.inChat && mayKnow(to, reader, last);
      },
    ),
  );
  for (const to of open)
    if (told.has(connections.attached(to).memberId))
      send(to, {
        type: "seen",
        chatId,
        all: false,
        seen: [{ memberId, messageId: last.id }],
      });
}

// ---- Typing ----

/**
 * When each person's typing in a chat was last passed on, oldest first. By
 * person and not by tab, so connecting again doesn't start it over. In memory
 * only: once the object has slept, one more can go through.
 */
const passedOn = new Map<string, number>();

/** Whether it's time to pass someone's typing on again, and notes that it was. */
function isTimeFor({ memberId, chatId }: Visible): boolean {
  const now = Date.now();
  for (const [key, at] of passedOn) {
    if (now - at < TYPING_EVERY) break;
    passedOn.delete(key);
  }
  const key = `${memberId} ${chatId}`;
  if (now - (passedOn.get(key) ?? -Infinity) < TYPING_EVERY) return false;
  passedOn.delete(key);
  passedOn.set(key, now);
  return true;
}

/** Tells the others in a chat that someone is typing there. */
export function tellTyping(chapter: Chapter, place: Visible): void {
  const { sql } = chapter;
  const { memberId, chatId } = place;
  if (!isTimeFor(place)) return;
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
 * of someone it isn't told of doesn't show. Someone who's hidden now goes with
 * the same words as someone who closed HQ.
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
  const before = new Map(onTabs().map((one) => [one.tab, one]));
  change();
  for (const { tab, online, chatId, seen } of onTabs()) {
    const was = before.get(tab)!;
    const people = [
      ...was.online
        .filter((id) => !online.includes(id))
        .map((memberId) => ({ memberId, online: false })),
      ...online
        .filter((id) => !was.online.includes(id))
        .map((memberId) => ({ memberId, online: true })),
    ];
    if (people.length > 0)
      chapter.send(tab, { type: "online", all: false, people });
    if (chatId && JSON.stringify(seen) !== JSON.stringify(was.seen))
      chapter.send(tab, { type: "seen", chatId, all: true, seen });
  }
}
