import { isIn, isFound, soughtIn } from "../../../../lib/messages/matching.ts";
import type {
  CommandOf,
  MessagesEvent,
  MessageView,
} from "../../../../lib/messages/contract.ts";
import { nextReset } from "../../../../lib/messages/reset.ts";
import { isOpen } from "../connections.ts";
import { rowsRead, watched, type Cursor } from "../counting.ts";
import {
  Refused,
  type Chapter,
  type From,
  type Later,
  type Part,
} from "../part.ts";
import { isClosed } from "../restoring.ts";
import { filesOf } from "../storage.ts";
import {
  asWordedFor,
  goneOf,
  itemsFor,
  MESSAGE_COLUMNS,
  pollOf,
  type MessageRow,
} from "../view.ts";
import { mayUse, visible, type Visible } from "../visible.ts";

/** How far back a search goes. */
const NEWEST = 20_000;
/** Everyone else's messages wait for this many to be gone through. */
const AT_A_TIME = 2_000;
const MOST_FOUND = 50;

/** A search that's under way. What it looks for is kept nowhere else. */
type Search = {
  sought: string;
  connection: WebSocket;
  found: string[];
  /** The number of the last message gone through. */
  before?: number;
  left: number;
};

/** The last search each tab asked for. */
const newest = new WeakMap<WebSocket, Search>();

type SearchedRow = MessageRow & { holds: number };

/** A query takes 100 values at most, and the chat is one. */
const IDS = 99;

/** The names of what these messages hold. */
function namesOf(
  sql: SqlStorage,
  chatId: string,
  rows: readonly SearchedRow[],
): Map<string, string[]> {
  const ids = rows.filter((row) => row.holds !== 0).map((row) => row.id);
  const names = new Map<string, string[]>();
  for (let i = 0; i < ids.length; i += IDS)
    for (const file of filesOf(sql, chatId, ids.slice(i, i + IDS)))
      names.set(file.message_id, [
        ...(names.get(file.message_id) ?? []),
        file.name,
      ]);
  return names;
}

/**
 * Those of these messages that this person may read and that have the words.
 * In code and not with LIKE, which takes 50 bytes at most, has signs of its own
 * and knows only the capitals of a to z.
 */
function having(
  sql: SqlStorage,
  place: Visible,
  rows: readonly SearchedRow[],
  sought: string,
): SearchedRow[] {
  const shown = asWordedFor(
    sql,
    place,
    rows.filter(
      (row) =>
        goneOf(row) === null &&
        !place.blocked.has(row.sender_id!) &&
        place.mayRead(row.n, row.sent_at),
    ),
  );
  const names = namesOf(sql, place.chatId, shown);
  return shown.filter((row) =>
    [
      row.text ?? "",
      ...(pollOf(row)?.options ?? []),
      ...(names.get(row.id) ?? []),
    ].some((words) => isIn(words, sought)),
  );
}

/** Ends a search that nobody waits for: its tab closed, or asked for another. */
function endUnwanted(search: Search): void {
  const { connection } = search;
  if (!isOpen(connection) || newest.get(connection) !== search)
    throw new Refused("too-fast");
}

/** Goes through the next messages back. Whether there are more to go through. */
function goOn(chapter: Chapter, place: Visible, search: Search): boolean {
  const cursors: Cursor[] = [];
  const sql = watched(chapter.sql, cursors);
  const size = Math.min(AT_A_TIME, search.left);
  const rows = sql
    .exec<SearchedRow>(
      `SELECT ${MESSAGE_COLUMNS}, holds FROM messages
       WHERE ${place.where} AND kind = 'message' ORDER BY n DESC LIMIT ?`,
      ...place.values({ before: search.before }),
      size,
    )
    .toArray();
  for (const { id } of having(sql, place, rows, search.sought))
    search.found.push(id);
  search.before = rows.at(-1)?.n;
  search.left -= rows.length;
  const mayReadOn = chapter.mayReadOn(search.connection, rowsRead(cursors));
  if (search.found.length >= MOST_FOUND) return false;
  if (rows.length < size || search.left === 0) return false;
  if (!mayReadOn) throw new Refused("search-day-limit", nextReset(Date.now()));
  return true;
}

/** Their place as it is now: it may have changed since the search began. */
function placeNow(sql: SqlStorage, { memberId, chatId }: Visible): Visible {
  if (!mayUse(sql, memberId)) throw new Refused("not-allowed");
  const place = visible(sql, memberId, chatId);
  if (!place) throw new Refused("not-found");
  if (isClosed(sql, chatId)) throw new Refused("closed");
  return place;
}

/**
 * What was found, read and compared again: any of it may have been deleted,
 * edited or put out of this person's sight since the search went past it.
 */
function answer(
  chapter: Chapter,
  place: Visible,
  { sought, found }: Search,
  { requestId, chatId }: CommandOf<"search">,
): MessagesEvent {
  const { sql } = chapter;
  const ids = found.slice(0, MOST_FOUND);
  const rows =
    ids.length === 0
      ? []
      : sql
          .exec<MessageRow>(
            `SELECT ${MESSAGE_COLUMNS} FROM messages INDEXED BY messages_by_id
             WHERE id IN (${ids.map(() => "?").join()}) AND ${place.where}`,
            ...ids,
            ...place.values(),
          )
          .toArray();
  return {
    type: "found",
    requestId,
    chatId,
    messages: itemsFor(
      chapter,
      place,
      rows.sort((a, b) => b.n - a.n),
    ).filter(
      (item): item is MessageView =>
        item.kind === "message" && isFound(item, sought),
    ),
  };
}

function search(
  chapter: Chapter,
  { connection, place }: From<"search">,
  command: CommandOf<"search">,
): MessagesEvent | Later {
  const asked: Search = {
    sought: soughtIn(command.text),
    connection,
    found: [],
    left: NEWEST,
  };
  newest.set(connection, asked);
  if (!goOn(chapter, place, asked))
    return answer(chapter, place, asked, command);
  return {
    later: async () => {
      do {
        await scheduler.wait(0);
        endUnwanted(asked);
      } while (goOn(chapter, placeNow(chapter.sql, place), asked));
      return (then) => answer(then, placeNow(then.sql, place), asked, command);
    },
  };
}

/** Finding words in one chat. */
export default { name: "search", commands: { search } } satisfies Part;
