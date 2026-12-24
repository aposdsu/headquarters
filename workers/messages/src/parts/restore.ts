import type {
  CallAnswer,
  CallBody,
  ChatPerson,
} from "../../../../lib/messages/contract.ts";
import { outSince } from "../../../../lib/messages/may.ts";
import {
  ROWS_A_DAY,
  WITH_MESSAGES,
} from "../../../../lib/messages/parts/restore.ts";
import { nextReset } from "../../../../lib/messages/reset.ts";
import { eraseWordsLater, goneMarks, wordsErased } from "../changing.ts";
import { rowsWritten, watched } from "../counting.ts";
import { isChatErased, isErased } from "../erased.ts";
import { MARGIN, newestNumber, numberBefore } from "../numbers.ts";
import type { Chapter, Part } from "../part.ts";
import {
  copiedOf,
  isClosed,
  restoreOf,
  type Copied,
  type Restore,
} from "../restoring.ts";
import { workOnFiles } from "../storage.ts";
import { lookFrom, type ChatRow, type MessageRow } from "../view.ts";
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
  sql: SqlStorage,
  chatId: string,
  { table, columns, rows }: CallBody<"restore-compare">,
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

function remember(sql: SqlStorage, chatId: string, copied: Copied): void {
  sql.exec(
    "UPDATE restores SET copied = ? WHERE chat_id = ?",
    JSON.stringify(copied),
    chatId,
  );
}

/** The chat's own row, only if it's gone. What HQ knows of it comes from HQ. */
function putChat(sql: SqlStorage, chatId: string, row: Row): void {
  // The people are saved with their names, and one of them may be erased.
  insert(sql, "chats", { ...row, people: null });
  remember(sql, chatId, {
    look: lookFrom(row as ChatRow),
    people: [],
    back: copiedOf(sql, chatId).back,
  });
}

/** How a chat looked to someone when they went, without anyone erased since. */
function withoutErased(sql: SqlStorage, kept: string): string {
  const look = JSON.parse(kept) as Kept;
  const first = look.first.filter(({ memberId }) => !isErased(sql, memberId));
  return JSON.stringify({ ...look, first } satisfies Kept);
}

/** How far someone has read, archived and cleared a chat, as message numbers. */
type Marks = {
  read_n: number;
  archived_n: number | null;
  cleared_n: number | null;
};

/**
 * Those marks once the copy's messages are back, or null when they stay as they
 * are. None goes back. Whatever was archived or cleared since the copy was set
 * when all of the copy's messages had been written, even if some were lost by
 * then, so it takes them all in.
 */
function marksAfter(here: Marks, copy: Row, newest: number): Marks | null {
  const sinceCopy = (mark: number | null, then: Value | undefined) =>
    mark !== null && mark > Number(then ?? -1) ? Math.max(mark, newest) : mark;
  const cleared = sinceCopy(here.cleared_n, copy.cleared_n);
  const theirs = (copy.cleared_n ?? null) as number | null;
  const next: Marks = {
    read_n: Math.max(here.read_n, Number(copy.read_n ?? 0)),
    archived_n: sinceCopy(here.archived_n, copy.archived_n),
    cleared_n:
      cleared === null || theirs === null
        ? (cleared ?? theirs)
        : Math.max(cleared, theirs),
  };
  return next.read_n === here.read_n &&
    next.archived_n === here.archived_n &&
    next.cleared_n === here.cleared_n
    ? null
    : next;
}

/** Whether a place in a chat may come back: only one of someone who's here. */
const isKnown = (sql: SqlStorage, memberId: string): boolean =>
  !isErased(sql, memberId) &&
  sql.exec("SELECT 1 FROM members WHERE id = ?", memberId).toArray().length > 0;

const marksOf = (
  sql: SqlStorage,
  chatId: string,
  memberId: string,
): Marks | null =>
  sql
    .exec<Marks>(
      "SELECT read_n, archived_n, cleared_n FROM seats WHERE member_id = ? AND chat_id = ?",
      memberId,
      chatId,
    )
    .toArray()
    .at(0) ?? null;

/**
 * People's places. One that's here stays as it is, except for the marks above.
 * A missing one comes back with all it held, but out of the chat: they may have
 * gone since, and would see its newer name and people on their list. HQ's state
 * then says whether they're in it and what they can read.
 */
function putSeats(
  sql: SqlStorage,
  chatId: string,
  { newest }: Restore,
  rows: readonly Row[],
): void {
  // A place in a chat there's nothing else of would break its owner's list.
  if (sql.exec("SELECT 1 FROM chats WHERE id = ?", chatId).toArray().length < 1)
    throw new Error("The chat's own row comes first");
  const copied = copiedOf(sql, chatId);
  const people = new Set(copied.people);
  const back = new Set(copied.back);
  for (const row of rows) {
    const memberId = row.member_id as string;
    if (!isKnown(sql, memberId)) continue;
    // One more than are ever shown, because nobody is shown themselves.
    if (row.here === 1 && people.size < 5) people.add(memberId);
    const here = marksOf(sql, chatId, memberId);
    if (here) {
      const next = marksAfter(here, row, newest);
      if (next)
        sql.exec(
          "UPDATE seats SET read_n = ?, archived_n = ?, cleared_n = ? WHERE member_id = ? AND chat_id = ?",
          next.read_n,
          next.archived_n,
          next.cleared_n,
          memberId,
          chatId,
        );
      continue;
    }
    const { kept = null } = row;
    insert(sql, "seats", {
      ...row,
      here: 0,
      kept: kept === null ? null : withoutErased(sql, kept as string),
    });
    back.add(memberId);
  }
  if (people.size > copied.people.length || back.size > copied.back.length)
    remember(sql, chatId, { ...copied, people: [...people], back: [...back] });
}

const messageNow = (sql: SqlStorage, id: string): Message | null =>
  sql
    .exec<Message>("SELECT * FROM messages WHERE id = ?", id)
    .toArray()
    .at(0) ?? null;

/**
 * What belongs to messages: reactions, votes, earlier wording. It comes back only with
 * a message that's missing. One that's still there keeps what it has, so what
 * someone took back since isn't put back.
 */
function putWithMessages(
  sql: SqlStorage,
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
    if (member_id !== null && isErased(sql, member_id as string)) continue;
    // The copy can't say whether a file is still in the bucket.
    insert(sql, table, table === "files" ? { ...row, place: "unknown" } : row);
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
  gone: ReturnType<typeof goneMarks>,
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
    // A link's may have been taken off since.
    mend.card = here.card ?? null;
    // It may have been ended since.
    mend.poll = here.poll ?? copy.poll ?? null;
  }
  const mark = gone.get(copy.id);
  if (mark && (mend.deleted_at ?? mend.removed_at) === null)
    mend[mark.how] = mark.at;
  if (wordsErased(mend, now))
    Object.assign(mend, { text: null, mentions: null, card: null, poll: null });
  return mend;
}

const differing = (mend: Message, here: Message) =>
  Object.keys(mend).filter((column) => mend[column] !== here[column]);

const isTaken = (sql: SqlStorage, chatId: string, n: number): boolean =>
  sql
    .exec("SELECT 1 FROM messages WHERE chat_id = ? AND n = ?", chatId, n)
    .toArray().length > 0;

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
  if (!isTaken(sql, chatId, n)) return;
  const by = Math.max(newest, n) + 1 - n;
  const last = newestNumber(sql, chatId);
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
  // One past the last of them is from before the numbers started again.
  for (const column of [
    "read_n",
    "up_to_n",
    "archived_n",
    "cleared_n",
    "emailed_n",
  ])
    sql.exec(
      `UPDATE seats SET ${column} = ${column} + ?
       WHERE chat_id = ? AND ${column} BETWEEN ? AND ?`,
      by,
      chatId,
      n,
      last,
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
  const gone = goneMarks(sql, chatId);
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

const DAY = 24 * 60 * 60_000;

/** The rows all restores have written since midnight UTC. */
const writtenToday = (sql: SqlStorage, now: number): number =>
  sql
    .exec<{ rows: number }>(
      "SELECT rows FROM restored_rows WHERE day = ?",
      Math.floor(now / DAY),
    )
    .toArray()
    .at(0)?.rows ?? 0;

function countWritten(sql: SqlStorage, now: number, rows: number): void {
  const day = Math.floor(now / DAY);
  sql.exec("DELETE FROM restored_rows WHERE day < ?", day);
  // Counting is a row too.
  sql.exec(
    `INSERT INTO restored_rows (day, rows) VALUES (?1, ?2)
     ON CONFLICT DO UPDATE SET rows = rows + ?2`,
    day,
    rows + 1,
  );
}

function start(
  { sql }: Chapter,
  chatId: string,
  { run, restoredTo, newest }: CallBody<"restore-start">,
): CallAnswer<"restore-start"> {
  if (isChatErased(sql, chatId)) return { closed: false };
  // Whoever left is shown the chat as it was in the copy their place came from,
  // and only one copy's look is remembered.
  const earlier = restoreOf(sql, chatId)?.restored_to ?? null;
  if (
    restoredTo !== null &&
    earlier !== null &&
    restoredTo !== earlier &&
    copiedOf(sql, chatId).back.length > 0
  )
    return { closed: true, onlyTo: earlier };
  // What's remembered of the copy stays: a run that carries on finds the
  // places an earlier one put back already here.
  sql.exec(
    `INSERT INTO restores (chat_id, run, restored_to, newest) VALUES (?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET run = excluded.run, newest = excluded.newest,
       restored_to = COALESCE(excluded.restored_to, restored_to),
       opens_with = NULL`,
    chatId,
    run,
    restoredTo,
    newest,
  );
  return { closed: true };
}

function rows(
  chapter: Chapter,
  chatId: string,
  sent: CallBody<"restore-rows">,
): CallAnswer<"restore-rows"> {
  const restore = restoreOf(chapter.sql, chatId);
  if (restore?.run !== sent.run || restore.opens_with !== null)
    throw new Error("Rows for a restore that isn't running");
  if (isChatErased(chapter.sql, chatId))
    throw new Error("HQ deleted this chat");
  const now = Date.now();
  if (writtenToday(chapter.sql, now) >= ROWS_A_DAY)
    return { added: 0, repaired: 0, until: nextReset(now) };

  const cursors: { readonly rowsWritten: number }[] = [];
  const sql = watched(chapter.sql, cursors);
  const { table } = sent;
  const copy = read(sql, chatId, sent);
  let done = { added: 0, repaired: 0 };
  if (table === "messages")
    done = putMessages({ ...chapter, sql }, chatId, restore, copy as Message[]);
  else if (table === "chats") putChat(sql, chatId, copy[0]!);
  else if (table === "seats") putSeats(sql, chatId, restore, copy);
  else putWithMessages(sql, table, copy);
  const written = rowsWritten(cursors);
  if (written > 0) countWritten(chapter.sql, now, written);
  return done;
}

/** Finds whether a row of the copy is here, by the columns of its key. */
function finder(sql: SqlStorage, table: string): (row: Row) => boolean {
  const key = sql
    .exec<{ name: string }>(
      "SELECT name FROM pragma_table_info(?) WHERE pk > 0",
      table,
    )
    .toArray()
    .map(({ name }) => name);
  const query = `SELECT 1 FROM ${table} WHERE ${key.map((column) => `${column} = ?`).join(" AND ")}`;
  return (row) =>
    sql.exec(query, ...key.map((column) => row[column]!)).toArray().length > 0;
}

/**
 * What putting these rows back would do. The rows it would write are about
 * right: each new row of a table is one, and one more for each of its indexes.
 * An index of only some rows isn't counted: few are in it.
 */
function compare(
  { sql }: Chapter,
  chatId: string,
  sent: CallBody<"restore-compare">,
): CallAnswer<"restore-compare"> {
  const { table } = sent;
  const copy = read(sql, chatId, sent);
  const isHere = finder(sql, table);
  // Its key is one of the indexes, because the tables have no row id.
  const each = sql
    .exec<{ count: number }>(
      "SELECT COUNT(*) AS count FROM pragma_index_list(?) WHERE partial = 0",
      table,
    )
    .one().count;
  const found = { missing: 0, damaged: 0, rows: 0 };
  if (table === "messages") {
    const now = Date.now();
    const gone = goneMarks(sql, chatId);
    for (const row of copy as Message[]) {
      const here = messageNow(sql, row.id);
      const mend = mended(sql, row, here, gone, now);
      if (!mend) continue;
      const changed = here ? differing(mend, here) : [];
      if (here && changed.length === 0) continue;
      const isNew = !here || changed.includes("n");
      found.rows += isNew ? each * (here ? 2 : 1) : 1;
      // Whatever has its number moves.
      if (isNew && isTaken(sql, chatId, mend.n)) found.rows += each * 2;
      if (mend.kind === "message") found[here ? "damaged" : "missing"] += 1;
    }
    return found;
  }
  for (const row of copy) {
    const { member_id = null, message_id = null } = row;
    if (table === "seats") {
      const memberId = member_id as string;
      if (!isKnown(sql, memberId)) continue;
      const here = marksOf(sql, chatId, memberId);
      if (!here) found.rows += each;
      else if (marksAfter(here, row, 0)) found.rows += 1;
    } else if (
      (message_id === null || !messageNow(sql, message_id as string)) &&
      (member_id === null || !isErased(sql, member_id as string)) &&
      !isHere(row)
    )
      found.rows += each;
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
  // A mark past the newest message would take in ones nobody has written yet.
  const within = (mark: number | null) =>
    mark === null ? null : Math.min(mark, newest);
  const seats = sql
    .exec<{
      member_id: string;
      periods: string;
      read_n: number;
      emailed_n: number;
      archived_n: number | null;
      cleared_n: number | null;
      after_n: number;
      up_to_n: number | null;
    }>(
      `SELECT member_id, periods, read_n, emailed_n, archived_n, cleared_n,
         after_n, up_to_n FROM seats WHERE chat_id = ?`,
      chatId,
    )
    .toArray();
  for (const { member_id, periods, ...is } of seats) {
    const theirs = JSON.parse(periods) as ChatPerson["periods"];
    const from = Math.min(...theirs.map((one) => one.from));
    const until = outSince(theirs);
    const next = {
      read_n: Math.min(is.read_n, newest),
      emailed_n: Math.min(is.emailed_n, newest),
      archived_n: within(is.archived_n),
      cleared_n: within(is.cleared_n),
      after_n: numberBefore(sql, chatId, from),
      up_to_n:
        is.up_to_n === null || until === null
          ? is.up_to_n
          : Math.max(is.up_to_n, numberBefore(sql, chatId, until + MARGIN)),
    };
    if (JSON.stringify(next) === JSON.stringify(is)) continue;
    sql.exec(
      `UPDATE seats SET read_n = ?, emailed_n = ?, archived_n = ?, cleared_n = ?,
         after_n = ?, up_to_n = ? WHERE member_id = ? AND chat_id = ?`,
      next.read_n,
      next.emailed_n,
      next.archived_n,
      next.cleared_n,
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
  workOnFiles(chapter);
  settleSeats(sql, chatId);
  // What was pinned, or was before that, may have been deleted since the copy,
  // or never came back.
  for (const pin of ["pinned_message", "replaced_pin"])
    sql.exec(
      `UPDATE chats SET ${pin} = NULL
       WHERE id = ? AND ${pin} IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM messages WHERE id = ${pin} AND chat_id = chats.id
           AND deleted_at IS NULL AND removed_at IS NULL)`,
      chatId,
    );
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
      restored_to INTEGER,
      newest INTEGER NOT NULL,
      opens_with TEXT,
      copied TEXT
    ) WITHOUT ROWID`,
    // How many rows restores wrote today, one row for the day.
    "restored-rows": `CREATE TABLE restored_rows (
      day INTEGER PRIMARY KEY,
      rows INTEGER NOT NULL
    )`,
  },
  calls: {
    "restore-counts": ({ sql }, chatId) => ({
      messages: sql
        .exec<{ count: number }>(
          "SELECT COUNT(*) AS count FROM messages WHERE chat_id = ? AND kind = 'message'",
          chatId,
        )
        .one().count,
      files: sql
        .exec<{ count: number }>(
          "SELECT COUNT(*) AS count FROM files WHERE chat_id = ? AND kind <> 'link'",
          chatId,
        )
        .one().count,
      closed: isClosed(sql, chatId),
    }),
    "restore-compare": compare,
    "restore-start": start,
    "restore-rows": rows,
    "restore-finish": finish,
  },
  erased: {
    chat: ({ sql }, chatId) =>
      void sql.exec("DELETE FROM restores WHERE chat_id = ?", chatId),
  },
} satisfies Part;
