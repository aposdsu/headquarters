import type {
  CommandOf,
  MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import {
  filesOf,
  linksOf,
  MEDIA_PAGE,
  type MediaItem,
  type MediaKind,
} from "../../../../lib/messages/media-items.ts";
import type { Chapter, From, Part } from "../part.ts";
import { filesOf as sentFiles, HOLDS, viewOf } from "../storage.ts";
import {
  asWordedFor,
  cardOf,
  goneOf,
  MESSAGE_COLUMNS,
  type MessageRow,
} from "../view.ts";
import type { Visible } from "../visible.ts";
import { numberOf } from "./reading.ts";

/** Read at once, since some of them may have nothing for this person. */
const AT_A_TIME = 2 * MEDIA_PAGE;

/**
 * True of every text with a website in it, as `linksOf` finds them, and of
 * few others. The index holds only these, so a message without one costs no row
 * more to write. A query has to say it in the same words to use the index, and
 * the index was made with these: another ending needs a new one.
 */
const MAY_HAVE_A_LINK = `(${[
  "://",
  ".gov",
  ".org",
  ".com",
  ".edu",
  ".net",
  ".us",
  ".be",
]
  .map((sign) => `instr(text, '${sign}') > 0`)
  .join(" OR ")})`;

/** The next messages back that may have a link in the words this person reads. */
function rowsWithLinks(sql: SqlStorage, place: Visible, before?: number) {
  const { where, chatId, outSince } = place;
  const values = place.values({ before });
  const now = `SELECT ${MESSAGE_COLUMNS} FROM messages INDEXED BY messages_with_links
    WHERE ${where} AND ${MAY_HAVE_A_LINK}`;
  const rows =
    outSince === null
      ? sql.exec<MessageRow>(
          `${now} ORDER BY n DESC LIMIT ?`,
          ...values,
          AT_A_TIME,
        )
      : // Someone who's out reads what a message said before a later edit, which
        // may have taken its link away.
        sql.exec<MessageRow>(
          `${now} UNION
           SELECT ${MESSAGE_COLUMNS} FROM messages INDEXED BY messages_by_id
           WHERE id IN (SELECT message_id FROM earlier_wording
             WHERE chat_id = ? AND at >= ? AND ${MAY_HAVE_A_LINK}) AND ${where}
           ORDER BY n DESC LIMIT ?`,
          ...values,
          chatId,
          outSince,
          ...values,
          AT_A_TIME,
        );
  return rows.toArray();
}

const INDEX = {
  photos: "messages_with_photos",
  files: "messages_with_files",
} as const;
/** In the words of the index, which a query has to use. */
const holding = (kind: "photos" | "files") => `holds & ${HOLDS[kind]}`;

/** The next messages back that hold photos, or other files. No edit changes those. */
const rowsWithFiles = (
  sql: SqlStorage,
  place: Visible,
  kind: "photos" | "files",
  before?: number,
): MessageRow[] =>
  sql
    .exec<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages INDEXED BY ${INDEX[kind]}
       WHERE ${place.where} AND ${holding(kind)} ORDER BY n DESC LIMIT ?`,
      ...place.values({ before }),
      AT_A_TIME,
    )
    .toArray();

/** What each of these messages, which this person may see, adds to the list. */
function itemsIn(
  chapter: Chapter,
  place: Visible,
  kind: MediaKind,
  rows: readonly MessageRow[],
): (() => MediaItem[])[] {
  const { sql } = chapter;
  const { chatId } = place;
  const about = (row: MessageRow) => ({
    id: row.id,
    from: row.sender_id!,
    at: row.sent_at,
  });
  if (kind === "links")
    return asWordedFor(sql, place, rows).map(
      (row) => () =>
        linksOf({ ...about(row), text: row.text ?? "", card: cardOf(row) }),
    );
  const held = sentFiles(
    sql,
    chatId,
    rows.map((row) => row.id),
  );
  return rows.map(
    (row) => () =>
      filesOf(kind, {
        ...about(row),
        files: held
          .filter((file) => file.message_id === row.id)
          .map((file) => viewOf(chapter, chatId, file)),
      }),
  );
}

/**
 * A page of photos, links or files. The next one starts after its last message,
 * so what one message has is never cut between two pages.
 */
function pageBefore(
  chapter: Chapter,
  place: Visible,
  kind: MediaKind,
  before?: number,
): { items: MediaItem[]; more: boolean } {
  const { sql } = chapter;
  const items: MediaItem[] = [];
  for (let from = before; ;) {
    const rows =
      kind === "links"
        ? rowsWithLinks(sql, place, from)
        : rowsWithFiles(sql, place, kind, from);
    const shown = rows.filter(
      (row) => goneOf(row) === null && !place.blocked.has(row.sender_id!),
    );
    // One at a time: a file's addresses are signed only when it's on the page.
    for (const itemsOfNext of itemsIn(chapter, place, kind, shown)) {
      const next = itemsOfNext();
      if (items.length + next.length > MEDIA_PAGE) return { items, more: true };
      items.push(...next);
    }
    if (rows.length < AT_A_TIME) return { items, more: false };
    from = rows.at(-1)!.n;
  }
}

function media(
  chapter: Chapter,
  { place }: From<"media">,
  { requestId, chatId, kind, before }: CommandOf<"media">,
): MessagesEvent {
  const from =
    before === null ? undefined : numberOf(chapter.sql, place, before);
  const page = pageBefore(chapter, place, kind, from);
  return { type: "media", requestId, chatId, ...page };
}

/** A chat's photos, links and files, newest first. */
export default {
  name: "media",
  steps: {
    links: `CREATE INDEX messages_with_links ON messages (chat_id, n)
      WHERE ${MAY_HAVE_A_LINK}`,
    // Each index holds only the messages that have some, so any other costs no
    // row more to write.
    files: `ALTER TABLE messages ADD COLUMN holds INTEGER NOT NULL DEFAULT 0;
    UPDATE messages SET
      holds = (SELECT MAX(kind = 'photo') * ${HOLDS.photos} + MAX(kind = 'file') * ${HOLDS.files}
        FROM files WHERE files.chat_id = messages.chat_id AND message_id = messages.id)
      WHERE id IN (SELECT message_id FROM files WHERE kind <> 'link');
    CREATE INDEX messages_with_photos ON messages (chat_id, n)
      WHERE ${holding("photos")};
    CREATE INDEX messages_with_files ON messages (chat_id, n)
      WHERE ${holding("files")}`,
  },
  commands: { media },
} satisfies Part;
