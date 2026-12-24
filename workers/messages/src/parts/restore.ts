import type {
  CallAnswer,
  CallBody,
  ChatPerson,
} from "../../../../lib/messages/contract.ts";
import { outSince } from "../../../../lib/messages/may.ts";
import { WITH_MESSAGES } from "../../../../lib/messages/parts/restore.ts";
import { eraseWordsLater, goneTimes, wordsErased } from "../changing.ts";
import { isChatErased, isErased } from "../erased.ts";
import { MARGIN, newestNumber, numberBefore } from "../numbers.ts";
import type { Chapter, Part } from "../part.ts";
import { isClosed, restoreOf, type Restore } from "../restoring.ts";
import type { MessageRow } from "../view.ts";
import type { Kept } from "../visible.ts";
import { eraseMessages, KEPT } from "./retention.ts";

type Value = string | number | null;
/** A row of a table, by column. */
type Row = Record<string, Value>;
/** All of a row of `messages`. */
type Message = MessageRow &
  Row & {
    chat_id: string;
    mentions: string | null;
    poll: string | null;
  };

/**
 * The copy's rows, with the columns the table has now. A copy can be from
 * before a column was added, and a column's name goes into a query.
 */
function read(
  { sql }: Chapter,
  chatId: string,
  {
    table,
    columns,
    rows,
  }: Pick<CallBody<"restore-rows">, "columns" | "rows"> & {
    table: string;
  },
): Row[] {
  const known = new Set(
    sql
      .exec<{ name: string }>("SELECT name FROM pragma_table_info(?)", table)
      .toArray()
      .map(({ name }) => name),
  );
  const chat = table === "chats" ? "id" : "chat_id";
  return rows.map((values) => {
    const row = Object.fromEntries(
      columns
        .map((column, i) => [column, values[i]] as const)
        .filter(([column]) => known.has(column)),
    ) as Row;
    if (values.length !== columns.length || row[chat] !== chatId)
      throw new Error("A row that isn't this chat's");
    return row;
  });
}

function insert(sql: SqlStorage, table: string, row: Row): void {
  const columns = Object.keys(row);
  sql.exec(
    `INSERT INTO ${table} (${columns.join()})
     VALUES (${columns.map(() => "?").join()}) ON CONFLICT DO NOTHING`,
    ...Object.values(row),
  );
}

/** The chat's own row, only if it's gone. What HQ knows of it comes from HQ. */
function putChat(sql: SqlStorage, row: Row): void {
  // The people are saved with their names, and one of them may be erased.
  insert(sql, "chats", { ...row, people: null });
}

/** How a chat looked to someone when they went, without anyone erased since. */
function withoutErased(sql: SqlStorage, kept: string): string {
  const look = JSON.parse(kept) as Kept;
  const first = look.first.filter(({ memberId }) => !isErased(sql, memberId));
  return JSON.stringify({ ...look, first } satisfies Kept);
}

/**
 * People's places. One that's here stays as it is, except how far they've read,
 * which never goes back. A missing one comes back with all it held, and HQ's
 * state then says whether they're in the chat and what they can read.
 */
function putSeats(sql: SqlStorage, chatId: string, rows: readonly Row[]): void {
  // A place in a chat there's nothing else of would break its owner's list.
  if (sql.exec("SELECT 1 FROM chats WHERE id = ?", chatId).toArray().length < 1)
    throw new Error("The chat's own row comes first");
  for (const row of rows) {
    const memberId = row.member_id as string;
    const known = sql
      .exec("SELECT 1 FROM members WHERE id = ?", memberId)
      .toArray();
    if (known.length === 0 || isErased(sql, memberId)) continue;
    sql.exec(
      "UPDATE seats SET read_n = ?1 WHERE member_id = ?2 AND chat_id = ?3 AND read_n < ?1",
      row.read_n ?? 0,
      memberId,
      chatId,
    );
    const { kept = null } = row;
    insert(sql, "seats", {
      ...row,
      kept: kept === null ? null : withoutErased(sql, kept as string),
    });
  }
}

const messageNow = (sql: SqlStorage, id: string): Message | null =>
  sql
    .exec<Message>("SELECT * FROM messages WHERE id = ?", id)
    .toArray()
    .at(0) ?? null;

/**
 * What belongs to messages: reactions, earlier wording. It comes back only with
 * a message that's missing. One that's still there keeps what it has, so what
 * someone took back since isn't put back.
 */
function putWithMessages(
  { sql }: Chapter,
  table: string,
  rows: readonly Row[],
): void {
  const missing = new Map<string, boolean>();
  for (const row of rows) {
    const messageId = row.message_id as string;
    if (!missing.has(messageId))
      missing.set(messageId, messageNow(sql, messageId) === null);
    if (!missing.get(messageId)) continue;
    const { member_id = null } = row;
    if (member_id === null || !isErased(sql, member_id as string))
      insert(sql, table, row);
  }
}

/**
 * How a message should be, from the copy's row and the one that's here. Null
 * when it mustn't come back: it's from an erased account, or past its time.
 */
function mended(
  sql: SqlStorage,
  copy: Message,
  here: Message | null,
  gone: ReadonlyMap<string, number>,
  now: number,
): Message | null {
  if (copy.sent_at < now - KEPT) return null;
  if (copy.sender_id !== null && isErased(sql, copy.sender_id)) return null;
  // Another chat's message by that id is never touched.
  if (here && here.chat_id !== copy.chat_id) return null;
  const { n, sent_at, sender_id } = copy;
  const goneHere = here && (here.deleted_at ?? here.removed_at) !== null;
  if (goneHere) return { ...here, n, sent_at, sender_id };
  const mend = { ...here, ...copy };
  if (here) {
    const { text, mentions, edited_at } = here;
    if (text !== null && (edited_at ?? 0) > (copy.edited_at ?? 0))
      Object.assign(mend, { text, mentions, edited_at });
    // It may have been ended since.
    mend.poll = here.poll ?? copy.poll ?? null;
  }
  const goneAt = gone.get(copy.id);
  if (goneAt !== undefined && (mend.deleted_at ?? mend.removed_at) === null) {
    const forReport = sql
      .exec("SELECT 1 FROM removed_for_reports WHERE message_id = ?", copy.id)
      .toArray();
    mend[forReport.length > 0 ? "removed_at" : "deleted_at"] = goneAt;
  }
  if (wordsErased(mend, now))
    Object.assign(mend, { text: null, mentions: null, card: null, poll: null });
  return mend;
}

const differing = (mend: Message, here: Message) =>
  Object.keys(mend).filter((column) => mend[column] !== here[column]);

/**
 * Frees a number for a message of the copy. Numbers start again only when a
 * chat has lost its newest messages and its own row, so everything from this
 * number on was sent since, and moves together to after all of the copy's.
 */
function makeRoom(
  sql: SqlStorage,
  chatId: string,
  n: number,
  newest: number,
): void {
  const taken = sql
    .exec("SELECT 1 FROM messages WHERE chat_id = ? AND n = ?", chatId, n)
    .toArray();
  if (taken.length === 0) return;
  const by = Math.max(newest, n) + 1 - n;
  const later = sql
    .exec<{ n: number }>(
      // The last goes first, so none lands on one that hasn't moved yet.
      "SELECT n FROM messages WHERE chat_id = ? AND n >= ? ORDER BY n DESC",
      chatId,
      n,
    )
    .toArray();
  for (const one of later)
    sql.exec(
      "UPDATE messages SET n = ? WHERE chat_id = ? AND n = ?",
      one.n + by,
      chatId,
      one.n,
    );
  sql.exec(
    "UPDATE chats SET erased_n = erased_n + ? WHERE id = ? AND erased_n >= ?",
    by,
    chatId,
    n,
  );
  for (const column of ["read_n", "up_to_n"])
    sql.exec(
      `UPDATE seats SET ${column} = ${column} + ? WHERE chat_id = ? AND ${column} >= ?`,
      by,
      chatId,
      n,
    );
}

function putMessages(
  chapter: Chapter,
  chatId: string,
  { newest }: Restore,
  rows: readonly Message[],
): CallAnswer<"restore-rows"> {
  const { sql } = chapter;
  const now = Date.now();
  const gone = goneTimes(sql);
  const done = { added: 0, repaired: 0 };
  for (const copy of rows) {
    const here = messageNow(sql, copy.id);
    const mend = mended(sql, copy, here, gone, now);
    if (!mend) continue;
    const changed = here ? differing(mend, here) : [];
    if (here && changed.length === 0) continue;
    if (here && !changed.includes("n")) {
      sql.exec(
        `UPDATE messages SET ${changed.map((column) => `${column} = ?`).join()}
         WHERE chat_id = ? AND n = ?`,
        ...changed.map((column) => mend[column]),
        chatId,
        here.n,
      );
    } else {
      if (here) sql.exec("DELETE FROM messages WHERE id = ?", here.id);
      makeRoom(sql, chatId, mend.n, newest);
      insert(sql, "messages", mend);
    }
    const goneAt = mend.removed_at ?? mend.deleted_at;
    if (goneAt !== null) {
      if (wordsErased(mend, now)) chapter.eraseKept(chatId, mend.id);
      else eraseWordsLater(chapter, mend.id, goneAt);
    }
    if (mend.kind === "message") done[here ? "repaired" : "added"] += 1;
  }
  return done;
}

function rows(
  chapter: Chapter,
  chatId: string,
  sent: CallBody<"restore-rows">,
): CallAnswer<"restore-rows"> {
  const { sql } = chapter;
  const restore = restoreOf(sql, chatId);
  if (restore?.run !== sent.run || restore.opens_with !== null)
    throw new Error("Rows for a restore that isn't running");
  if (isChatErased(sql, chatId)) throw new Error("HQ deleted this chat");
  const { table } = sent;
  const copy = read(chapter, chatId, sent);
  if (table === "messages")
    return putMessages(chapter, chatId, restore, copy as Message[]);
  if (table === "chats") putChat(sql, copy[0]!);
  else if (table === "seats") putSeats(sql, chatId, copy);
  else putWithMessages(chapter, table, copy);
  return { added: 0, repaired: 0 };
}

function compare(
  chapter: Chapter,
  chatId: string,
  sent: CallBody<"restore-compare">,
): CallAnswer<"restore-compare"> {
  const { sql } = chapter;
  const now = Date.now();
  const gone = goneTimes(sql);
  const found = { missing: 0, damaged: 0 };
  for (const copy of read(chapter, chatId, {
    ...sent,
    table: "messages",
  }) as Message[]) {
    if (copy.kind !== "message") continue;
    const here = messageNow(sql, copy.id);
    const mend = mended(sql, copy, here, gone, now);
    if (!mend) continue;
    if (!here) found.missing += 1;
    else if (differing(mend, here).length > 0) found.damaged += 1;
  }
  return found;
}

/**
 * Works out again the numbers around what each person can read: they were found
 * while messages were missing. Which messages those are is still up to the
 * periods HQ sends.
 */
function settleSeats(sql: SqlStorage, chatId: string): void {
  const newest = newestNumber(sql, chatId);
  const seats = sql
    .exec<{
      member_id: string;
      periods: string;
      read_n: number;
      after_n: number;
      up_to_n: number | null;
    }>(
      "SELECT member_id, periods, read_n, after_n, up_to_n FROM seats WHERE chat_id = ?",
      chatId,
    )
    .toArray();
  for (const { member_id, periods, ...is } of seats) {
    const theirs = JSON.parse(periods) as ChatPerson["periods"];
    const from = Math.min(...theirs.map((one) => one.from));
    const until = outSince(theirs);
    const next = {
      read_n: Math.min(is.read_n, newest),
      after_n: numberBefore(sql, chatId, from),
      up_to_n:
        is.up_to_n === null || until === null
          ? is.up_to_n
          : Math.max(is.up_to_n, numberBefore(sql, chatId, until + MARGIN)),
    };
    if (JSON.stringify(next) === JSON.stringify(is)) continue;
    sql.exec(
      "UPDATE seats SET read_n = ?, after_n = ?, up_to_n = ? WHERE member_id = ? AND chat_id = ?",
      next.read_n,
      next.after_n,
      next.up_to_n,
      member_id,
      chatId,
    );
  }
}

function finish(
  chapter: Chapter,
  chatId: string,
  { run, opensWith }: CallBody<"restore-finish">,
): CallAnswer<"restore-finish"> {
  const { sql } = chapter;
  if (restoreOf(sql, chatId)?.run !== run)
    throw new Error("The end of a restore that isn't running");
  // An account can be erased while its messages are on their way back.
  const erased = sql
    .exec<{ n: number; id: string }>(
      `SELECT n, id FROM messages WHERE chat_id = ?
         AND sender_id IN (SELECT member_id FROM erased_members)`,
      chatId,
    )
    .toArray();
  eraseMessages(chapter, chatId, erased);
  // These came first, and some of their messages mustn't come back.
  for (const table of WITH_MESSAGES)
    sql.exec(
      `DELETE FROM ${table} WHERE chat_id = ?
         AND NOT EXISTS (SELECT 1 FROM messages WHERE id = message_id)`,
      chatId,
    );
  settleSeats(sql, chatId);
  sql.exec(
    "UPDATE restores SET opens_with = ? WHERE chat_id = ?",
    opensWith,
    chatId,
  );
  return { ok: true };
}

/**
 * Puts one chat back as it was in a copy of an earlier time, while every other
 * goes on. It adds and mends, and takes nothing away: what was deleted, removed,
 * edited or erased since stays that way. HQ's state opens the chat at the end.
 */
export default {
  name: "restore",
  steps: {
    restores: `CREATE TABLE restores (
      chat_id TEXT PRIMARY KEY,
      run TEXT NOT NULL,
      newest INTEGER NOT NULL,
      opens_with TEXT
    ) WITHOUT ROWID`,
  },
  calls: {
    "restore-counts": ({ sql }, chatId) => ({
      messages: sql
        .exec<{ count: number }>(
          "SELECT COUNT(*) AS count FROM messages WHERE chat_id = ? AND kind = 'message'",
          chatId,
        )
        .one().count,
      // The service keeps none yet.
      files: 0,
      closed: isClosed(sql, chatId),
    }),
    "restore-compare": compare,
    "restore-start": ({ sql }, chatId, { run, newest }) => {
      if (isChatErased(sql, chatId)) return { closed: false };
      sql.exec(
        "INSERT OR REPLACE INTO restores (chat_id, run, newest) VALUES (?, ?, ?)",
        chatId,
        run,
        newest,
      );
      return { closed: true };
    },
    "restore-rows": rows,
    "restore-finish": finish,
  },
  erased: {
    chat: ({ sql }, chatId) =>
      void sql.exec("DELETE FROM restores WHERE chat_id = ?", chatId),
  },
} satisfies Part;
