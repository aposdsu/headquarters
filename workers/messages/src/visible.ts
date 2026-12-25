import type { z } from "zod";
import type {
  ChatPerson,
  ChatView,
  period,
} from "../../../lib/messages/contract.ts";
import { mayRead, outSince } from "../../../lib/messages/may.ts";
import { unwrittenOf } from "./unwritten.ts";

/** A person's place in a chat, now or in the past. */
export type Seat = Pick<ChatPerson, "inChat" | "isAdmin" | "lets">;

/** How a chat looks to the people in it. */
export type Look = Pick<
  ChatView,
  | "name"
  | "description"
  | "size"
  | "everyone"
  | "event"
  | "settings"
  | "readOnly"
  | "takesMessages"
>;

/** How it looked to someone when they went: all they're told of it since. */
export type Kept = Look & Pick<ChatView, "first">;

/** What someone did to a chat on their own list. */
export interface Arranged {
  pinnedAt: number | null;
  /** `FOR_GOOD`, or a time, which may have passed. */
  mutedUntil: number | null;
  mentionsThrough: boolean;
  /** The newest number when they archived it. A later message brings it back. */
  archivedN: number | null;
  /** The newest number when they deleted it for themselves. */
  clearedN: number | null;
  markedUnread: boolean;
}

/** A mute with no end: later than any time there is. */
export const FOR_GOOD = Number.MAX_SAFE_INTEGER;
export const isMuted = ({ mutedUntil }: Pick<Arranged, "mutedUntil">) =>
  mutedUntil !== null && mutedUntil > Date.now();

/** What one person may read in one chat. */
export interface Visible {
  memberId: string;
  chatId: string;
  seat: Seat;
  leftHow: ChatPerson["leftHow"];
  /** Set while they're out of it, unless the service never knew them in it. */
  kept: Kept | null;
  /** When they last came in. */
  since: number;
  /** When they went, or null while they're in it. No later edit is for them. */
  outSince: number | null;
  /** The number of the last message their tab said they'd read. */
  readTo: number;
  /** The number of the last message they've been emailed about. */
  emailedTo: number;
  arranged: Arranged;
  /** Whether they show how far they've read and when they type, and are shown it. */
  showsSeen: boolean;
  /** Whose messages are kept out of their sight, and count for nothing. */
  blocked: ReadonlySet<string>;
  /** Whether they may read a message with this number, sent then. */
  mayRead(n: number, sentAt: number): boolean;
  /**
   * The same as a condition on `messages`. It names the chat too, so a query
   * that uses it can't reach another one.
   */
  where: string;
  /**
   * The values `where` needs, for the numbers after one, before one or both.
   * Ask here and not with a condition of your own: a query goes by one limit at
   * each end, and with two it can read everything up to the wider one.
   * `cleared` takes in what they deleted for themselves, which is only for what
   * others are told of how far they've read: never for what they see.
   */
  values(range?: {
    after?: number;
    before?: number;
    cleared?: boolean;
  }): (string | number)[];
}

type SeatRow = {
  chat_id: string;
  here: number;
  admin: number;
  lets: string;
  left_how: string | null;
  kept: string | null;
  read_n: number;
  emailed_n: number;
  pinned_at: number | null;
  muted_until: number | null;
  mentions_through: number;
  archived_n: number | null;
  cleared_n: number | null;
  marked_unread: number;
  after_n: number;
  up_to_n: number | null;
  periods: string;
  show_seen: number | null;
  blocked: string | null;
};
const SEATS = `SELECT chat_id, here, admin, lets, left_how, kept, read_n, emailed_n,
    pinned_at, muted_until, mentions_through, archived_n, cleared_n,
    marked_unread, after_n, up_to_n, periods, show_seen, blocked
  FROM seats LEFT JOIN members ON members.id = member_id WHERE member_id = ?`;

/**
 * What `mayRead` says, for a query. The periods go in as one value, because a
 * query takes 100 at most.
 */
const WHERE = `(chat_id = ? AND n > ? AND n <= ? AND EXISTS (
  SELECT 1 FROM json_each(?) WHERE sent_at >= value ->> 'from'
    AND (value ->> 'until' IS NULL OR sent_at < value ->> 'until')))`;

function placeFrom(sql: SqlStorage, memberId: string, row: SeatRow): Visible {
  const chatId = row.chat_id;
  // What they've read since it was written, which isn't in the row yet.
  const read = unwrittenOf(sql)?.overlay(memberId, chatId);
  const periods = JSON.parse(row.periods) as z.infer<typeof period>[];
  // A chat they deleted for themselves starts after what was there then.
  const after = Math.max(row.after_n, row.cleared_n ?? 0);
  const upTo = row.up_to_n ?? Number.MAX_SAFE_INTEGER;
  return {
    memberId,
    chatId,
    seat: {
      inChat: row.here === 1,
      isAdmin: row.admin === 1,
      lets: JSON.parse(row.lets) as Seat["lets"],
    },
    leftHow: row.left_how as Visible["leftHow"],
    kept: row.kept === null ? null : (JSON.parse(row.kept) as Kept),
    since: Math.max(0, ...periods.map(({ from }) => from)),
    outSince: outSince(periods),
    readTo: read?.n ?? row.read_n,
    emailedTo: row.emailed_n,
    arranged: {
      pinnedAt: row.pinned_at,
      mutedUntil: row.muted_until,
      mentionsThrough: row.mentions_through === 1,
      archivedN: read ? read.archivedN : row.archived_n,
      clearedN: row.cleared_n,
      markedUnread: read ? false : row.marked_unread === 1,
    },
    showsSeen: row.show_seen === 1,
    blocked: new Set(
      row.blocked === null ? [] : (JSON.parse(row.blocked) as string[]),
    ),
    mayRead: (n, sentAt) => n > after && n <= upTo && mayRead(periods, sentAt),
    where: WHERE,
    values: (range = {}) => [
      chatId,
      Math.max(range.cleared ? row.after_n : after, range.after ?? 0),
      Math.min(upTo, (range.before ?? Infinity) - 1),
      row.periods,
    ],
  };
}

/**
 * Whether HQ says this member may use messages. Not until it has said so: being
 * named in a chat isn't enough.
 */
export const mayUse = (sql: SqlStorage, memberId: string): boolean =>
  sql
    .exec<{ may_use: number }>(
      "SELECT may_use FROM members WHERE id = ?",
      memberId,
    )
    .toArray()
    .at(0)?.may_use === 1;

/**
 * The one way to any message: every read, and every message passed on, goes
 * through this. Null when the person was never in the chat, which looks the
 * same as a chat that doesn't exist.
 */
export function visible(
  sql: SqlStorage,
  memberId: string,
  chatId: string,
): Visible | null {
  const [row] = sql.exec<SeatRow>(`${SEATS} AND chat_id = ?`, memberId, chatId);
  return row ? placeFrom(sql, memberId, row) : null;
}

/** Someone's place in every chat they're in, or were. */
export const placesOf = (sql: SqlStorage, memberId: string): Visible[] =>
  sql
    .exec<SeatRow>(SEATS, memberId)
    .toArray()
    .map((row) => placeFrom(sql, memberId, row));
