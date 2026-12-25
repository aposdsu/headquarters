import type {
  CallAnswer,
  CallBody,
  ChatState,
} from "../../../lib/messages/contract.ts";
import { appOf } from "./hq.ts";
import { logFailure } from "./log.ts";
import { toldBy } from "./mentions.ts";
import type { Chapter } from "./part.ts";
import { isClosed } from "./restoring.ts";
import { unwrittenOf } from "./unwritten.ts";
import { peopleIn, type MessageRow } from "./view.ts";
import { FOR_GOOD, visible, type Visible } from "./visible.ts";

// Who's told on their devices that a chat has something new. A chat is looked at
// 10 seconds after a message, once for everything written meanwhile, and whoever
// is owed a push then gets one, all of them in one call to HQ. Whoever a message
// mentions is told of that one by itself, with no waits.

type Device = CallBody<"push">["pushes"][number]["devices"][number];

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** Long enough to read it on a screen first. */
const AFTER = 10 * SECOND;
/**
 * After each push about a chat somebody still hasn't read, how long until the
 * next. The last one goes on.
 */
const WAITS = [5, 10, 20, 40, 60, 180].map((minutes) => minutes * MINUTE);
/** A tab on screen pings every 45 seconds, so one silent for longer is lost. */
const QUIET = MINUTE;
const MOST_TRIES = 3;
/** How many of a chat's newest messages are looked at. */
const NEWEST = 50;
/** Devices in one of a call's pushes. */
const AT_ONCE = 1_000;

/**
 * Looking at a chat reads about 3 rows for each person in it, so a bigger one is
 * looked at less often: however much is written there, that's about a million
 * rows a day at most, of the 5 million there are.
 */
const EACH_PERSON = 250;
const spacing = (people: number) => {
  const ms = people * EACH_PERSON;
  return ms > AFTER ? ms : 0;
};

export const PUSH = "push";
/** What's noted for a chat, with which try it is after the first. */
const noted = (chatId: string, tries = 1) =>
  tries === 1 ? chatId : `${chatId} ${tries}`;

/** Whether one of someone's tabs is on screen: with `chatId`, showing that chat. */
const isLooking = (
  { connections }: Chapter,
  memberId: string,
  chatId?: string,
) =>
  connections.of(memberId).some((one) => {
    const tab = connections.attached(one);
    return (
      tab.visible &&
      (chatId === undefined || tab.chatId === chatId) &&
      Date.now() <= connections.heardAt(one) + QUIET
    );
  });

const pushAfter = (sql: SqlStorage, chatId: string) =>
  sql
    .exec<{ push_after: number }>(
      "SELECT push_after FROM chats WHERE id = ?",
      chatId,
    )
    .one().push_after;

/** Notes that a chat has a new message, unless that's noted or all have it on screen. */
export function pushLater(
  chapter: Chapter,
  { chatId, memberId }: Visible,
  sentAt: number,
): void {
  const { sql, later } = chapter;
  if (!appOf(sql)) return;
  if (
    peopleIn(sql, chatId).every(
      (one) =>
        one.memberId === memberId || isLooking(chapter, one.memberId, chatId),
    )
  )
    return;
  const at = Math.max(sentAt + AFTER, pushAfter(sql, chatId));
  const tries = Array.from({ length: MOST_TRIES }, (_, i) =>
    noted(chatId, i + 1),
  );
  // Whatever looks at the chat before then notes what's too new for it.
  const [soon] = sql.exec(
    `SELECT 1 FROM due WHERE at > ? AND at <= ? AND kind = ?
       AND what IN (SELECT value FROM json_each(?)) LIMIT 1`,
    sentAt,
    at,
    PUSH,
    JSON.stringify(tries),
  );
  if (!soon) later(at, PUSH, noted(chatId));
}

type Loud = {
  n: number;
  sender_id: string;
  sent_at: number;
  /** Whom it mentions, who have a push of their own for it. */
  told: ReadonlySet<string>;
};

/** The chat's newest messages that notify people, but for those of anyone who may no longer send. */
function loudOnes(sql: SqlStorage, chatId: string): Loud[] {
  const newest = sql
    .exec<Omit<Loud, "told"> & { mentions: string | null }>(
      `SELECT n, sender_id, sent_at, mentions FROM (
         SELECT * FROM messages WHERE chat_id = ? ORDER BY n DESC LIMIT ?)
       WHERE kind = 'message' AND silent = 0
         AND deleted_at IS NULL AND removed_at IS NULL`,
      chatId,
      NEWEST,
    )
    .toArray();
  const off = new Set(
    sql
      .exec<{ id: string }>(
        `SELECT id FROM members
         WHERE id IN (SELECT value FROM json_each(?)) AND may_send = 0`,
        JSON.stringify([...new Set(newest.map((one) => one.sender_id))]),
      )
      .toArray()
      .map(({ id }) => id),
  );
  return newest
    .filter((one) => !off.has(one.sender_id))
    .map(({ mentions, ...one }) => ({ ...one, told: toldBy(mentions) }));
}

/** What nobody is pushed about: what they've read or deleted for themselves. */
const DONE_TO = "MAX(read_n, COALESCE(cleared_n, 0))";

type Seat = {
  member_id: string;
  done_to: number;
  muted_until: number | null;
  pushed_at: number | null;
  push_step: number;
};

/** Who a push is for, with their devices. */
type Owed = {
  memberId: string;
  doneTo: number;
  devices: Device[];
};
/** The same, with who wrote the newest message it's about. */
type OwedNews = Owed & { from: string };

/**
 * Who's owed a push for these messages now, and when the first of those who had
 * one too lately is.
 */
function whoIsOwed(
  chapter: Chapter,
  chatId: string,
  messages: readonly Loud[],
  now: number,
): { owed: OwedNews[]; next: number | null } {
  const { sql } = chapter;
  // How far people have read may still be waiting in memory: they're not
  // pushed about what they have read.
  unwrittenOf(sql)?.write();
  const news = new Map<string, { doneTo: number; messages: Loud[] }>();
  let next: number | null = null;
  const seats = sql.exec<Seat>(
    `SELECT member_id, ${DONE_TO} AS done_to, muted_until, pushed_at, push_step
     FROM seats WHERE chat_id = ? AND here = 1`,
    chatId,
  );
  for (const seat of seats) {
    const { member_id: memberId, done_to: doneTo, muted_until: muted } = seat;
    if (muted !== null && muted > now) continue;
    // What was written while it was muted stays quiet once that has ended.
    const since = Math.max(seat.pushed_at ?? 0, muted ?? 0);
    const theirs = messages.filter(
      (one) =>
        one.n > doneTo &&
        one.sent_at > since &&
        one.sender_id !== memberId &&
        !one.told.has(memberId),
    );
    if (theirs.length === 0) continue;
    if (seat.pushed_at !== null && seat.push_step > 0) {
      const wait = WAITS[Math.min(seat.push_step, WAITS.length) - 1]!;
      const ends = seat.pushed_at + wait;
      if (now < ends) {
        next = Math.min(next ?? FOR_GOOD, ends);
        continue;
      }
    }
    if (!isLooking(chapter, memberId))
      news.set(memberId, { doneTo, messages: theirs });
  }
  const reachable = sql
    .exec<{ id: string; devices: string }>(
      `SELECT id, devices FROM members
       WHERE id IN (SELECT value FROM json_each(?))
         AND push = 1 AND may_use = 1 AND devices <> '[]'`,
      JSON.stringify([...news.keys()]),
    )
    .toArray();
  const owed = reachable.flatMap(({ id: memberId, devices }) => {
    const { doneTo, messages: theirs } = news.get(memberId)!;
    const place = visible(sql, memberId, chatId)!;
    // Newest first, so it's the one the push is worded from.
    const newest = theirs.find(
      (one) =>
        !place.blocked.has(one.sender_id) && place.mayRead(one.n, one.sent_at),
    );
    return newest
      ? [
          {
            memberId,
            doneTo,
            devices: JSON.parse(devices) as Device[],
            from: newest.sender_id,
          },
        ]
      : [];
  });
  return { owed, next };
}

/**
 * "Jordan Lee sent you a message.", which says who or where and never what.
 * Answers with the sentence for whoever's newest message is from this person.
 */
function wordsFor(sql: SqlStorage, chatId: string): (from: string) => string {
  const { kind, name } = sql
    .exec<{ kind: string; name: string | null }>(
      "SELECT kind, name FROM chats WHERE id = ?",
      chatId,
    )
    .one();
  if ((kind as ChatState["kind"]) === "direct")
    return (from) => {
      const sender = sql
        .exec<{ name: string }>("SELECT name FROM members WHERE id = ?", from)
        .one();
      return `${sender.name} sent you a message.`;
    };
  // Never who's in a group nobody named: a push shows on a locked phone.
  return () => `New messages in ${name ?? "a group chat"}.`;
}

/** Takes these devices off whoever has them. HQ hears of them with their next state. */
function forget(
  sql: SqlStorage,
  owed: readonly Owed[],
  gone: ReadonlySet<string>,
): void {
  for (const { memberId, devices } of owed) {
    if (!devices.some((one) => gone.has(one.endpoint))) continue;
    // Read again: their state may have changed while HQ was sending.
    const [now] = sql.exec<{ devices: string; gone_devices: string }>(
      "SELECT devices, gone_devices FROM members WHERE id = ?",
      memberId,
    );
    if (!now) continue;
    const held = JSON.parse(now.devices) as Device[];
    const dead = held.filter((one) => gone.has(one.endpoint));
    sql.exec(
      "UPDATE members SET devices = ?, gone_devices = ? WHERE id = ?",
      JSON.stringify(held.filter((one) => !gone.has(one.endpoint))),
      JSON.stringify([
        ...(JSON.parse(now.gone_devices) as string[]),
        ...dead.map((one) => one.endpoint),
      ]),
      memberId,
    );
  }
}

/** Looks at a chat and sends whatever pushes are owed there now. */
export async function push(chapter: Chapter, what: string): Promise<void> {
  const { sql, later } = chapter;
  const [chatId, tried = "1"] = what.split(" ") as [string, string?];
  const app = appOf(sql);
  const [chat] = sql.exec<{ size: number }>(
    "SELECT size FROM chats WHERE id = ?",
    chatId,
  );
  // Nobody could open one that's closed for a restore. What's new there still
  // shows as unread once it's open.
  if (!app || !chat || isClosed(sql, chatId)) return;
  const now = Date.now();
  const again = (after: number) =>
    sql.exec("UPDATE chats SET push_after = ? WHERE id = ?", after, chatId);
  const space = spacing(chat.size);
  const loud = loudOnes(sql, chatId);
  const settled = loud.filter((one) => one.sent_at + AFTER <= now);
  // What was written in the last few seconds gets its own 10.
  if (loud.length > settled.length)
    later(Math.max(loud[0]!.sent_at + AFTER, now + space), PUSH, noted(chatId));
  if (settled.length === 0) return;
  if (space > 0) again(now + space);

  const { owed, next } = whoIsOwed(chapter, chatId, settled, now);
  if (next !== null) later(Math.max(next, now + space), PUSH, noted(chatId));
  if (owed.length === 0) return;

  const words = wordsFor(sql, chatId);
  const untried = await sendAll(
    chapter,
    chatId,
    owed.map((one) => ({ ...one, body: words(one.from) })),
    now,
  );
  if (untried.length === 0) return;
  const tries = Number(tried);
  const after = Date.now() + tries * MINUTE;
  // Messages written until then wait for it too, so HQ being down doesn't
  // cost a try for each of them.
  again(after);
  // Dropped after the last: the message still shows as unread.
  if (tries < MOST_TRIES) later(after, PUSH, noted(chatId, tries + 1));
}

/**
 * Sends these in one call to HQ, and keeps that they were. Answers with those
 * it couldn't try.
 */
async function sendAll(
  { sql, askHq }: Chapter,
  chatId: string,
  owed: readonly (Owed & { body: string })[],
  now: number,
): Promise<readonly Owed[]> {
  const byWords = new Map<string, Device[]>();
  for (const { body, devices } of owed)
    byWords.set(body, [...(byWords.get(body) ?? []), ...devices]);
  const pushes = [];
  for (const [body, devices] of byWords)
    for (let i = 0; i < devices.length; i += AT_ONCE)
      pushes.push({
        devices: devices.slice(i, i + AT_ONCE),
        title: appOf(sql)!.name,
        body,
        chatId,
      });
  let answer: CallAnswer<"push">;
  try {
    answer = await askHq(PUSH, { pushes });
  } catch (error) {
    logFailure("push", error);
    return owed;
  }
  const gone = new Set(answer.gone);
  // HQ ran out of time before these. Someone it reached on one device isn't
  // pushed again for the others, which would buzz the first one twice.
  const untried = new Set(answer.untried);
  const reached = owed.filter(({ devices }) =>
    devices.some((one) => !untried.has(one.endpoint)),
  );
  // Reading that came while HQ was asked is written before it's compared.
  unwrittenOf(sql)?.write();
  for (const { memberId, doneTo } of reached)
    sql.exec(
      // Not for someone who has read it meanwhile, whose waits start over.
      `UPDATE seats SET pushed_at = ?, push_step = push_step + 1
       WHERE member_id = ? AND chat_id = ? AND ${DONE_TO} = ?`,
      now,
      memberId,
      chatId,
      doneTo,
    );
  if (gone.size > 0) forget(sql, owed, gone);
  return owed.filter((one) => !reached.includes(one));
}

export const MENTION = "mention";

/**
 * Notes that a message has someone to tell that it mentions them. Not with the
 * chat's own look: that one waits longer in a big chat, and reads everyone.
 */
export function mentionLater(
  { sql, later }: Chapter,
  { id, sender_id, sent_at, mentions }: MessageRow,
): void {
  if (appOf(sql) && [...toldBy(mentions)].some((one) => one !== sender_id))
    later(sent_at + AFTER, MENTION, id);
}

/**
 * Tells those a message mentions who haven't seen it, once and past any mute
 * that lets mentions through. `what` is the message, then for another try which
 * it is and who is left.
 */
export async function tellMentioned(
  chapter: Chapter,
  what: string,
): Promise<void> {
  const { sql, later } = chapter;
  const [messageId, tried = "1", left] = what.split(" ") as [
    string,
    string?,
    string?,
  ];
  // As it is now: it may have been edited or deleted since.
  const [row] = sql.exec<{
    chat_id: string;
    n: number;
    sender_id: string;
    sent_at: number;
    mentions: string | null;
    from_name: string;
    chat_name: string | null;
  }>(
    `SELECT chat_id, n, sender_id, sent_at, mentions,
       members.name AS from_name, chats.name AS chat_name
     FROM messages JOIN members ON members.id = sender_id
       JOIN chats ON chats.id = chat_id
     WHERE messages.id = ? AND silent = 0 AND may_send = 1
       AND deleted_at IS NULL AND removed_at IS NULL`,
    messageId,
  );
  if (!row || !appOf(sql) || isClosed(sql, row.chat_id)) return;
  const { chat_id: chatId, n, sender_id: from, sent_at: sentAt } = row;
  const body = `${row.from_name} mentioned you in ${row.chat_name ?? "a group chat"}.`;
  const owed = [...toldBy(row.mentions)].flatMap((memberId) => {
    if (memberId === from || (left && !left.split(",").includes(memberId)))
      return [];
    const place = visible(sql, memberId, chatId);
    if (!place?.seat.inChat || place.readTo >= n) return [];
    const { mutedUntil, mentionsThrough } = place.arranged;
    if (
      place.blocked.has(from) ||
      !place.mayRead(n, sentAt) ||
      (!mentionsThrough && (mutedUntil ?? 0) >= sentAt) ||
      isLooking(chapter, memberId)
    )
      return [];
    const [member] = sql.exec<{ devices: string }>(
      `SELECT devices FROM members
       WHERE id = ? AND push = 1 AND may_use = 1 AND devices <> '[]'`,
      memberId,
    );
    if (!member) return [];
    const devices = JSON.parse(member.devices) as Device[];
    const doneTo = Math.max(place.readTo, place.arranged.clearedN ?? 0);
    return [{ memberId, doneTo, devices, body }];
  });
  if (owed.length === 0) return;
  const untried = await sendAll(chapter, chatId, owed, Date.now());
  const tries = Number(tried);
  if (untried.length > 0 && tries < MOST_TRIES)
    later(
      Date.now() + tries * MINUTE,
      MENTION,
      `${messageId} ${tries + 1} ${untried.map((one) => one.memberId).join()}`,
    );
}
