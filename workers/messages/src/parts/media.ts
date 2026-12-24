import type {
  CommandOf,
  MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import {
  linksOf,
  MEDIA_PAGE,
  type LinkItem,
} from "../../../../lib/messages/link-items.ts";
import type { Chapter, From, Part } from "../part.ts";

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
function rowsBefore(sql: SqlStorage, place: Visible, before?: number) {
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

/**
 * A page of links. The next one starts after its last message, so a message's
 * links are never cut between two pages.
 */
function linksBefore(
  sql: SqlStorage,
  place: Visible,
  before?: number,
): { items: LinkItem[]; more: boolean } {
  const items: LinkItem[] = [];
  for (let from = before; ;) {
    const rows = rowsBefore(sql, place, from);
    const shown = rows.filter(
      (row) => goneOf(row) === null && !place.blocked.has(row.sender_id!),
    );
    for (const row of asWordedFor(sql, place, shown)) {
      const links = linksOf({
        id: row.id,
        from: row.sender_id!,
        at: row.sent_at,
        text: row.text ?? "",
        card: cardOf(row),
      });
      if (items.length + links.length > MEDIA_PAGE)
        return { items, more: true };
      items.push(...links);
    }
    if (rows.length < AT_A_TIME) return { items, more: false };
    from = rows.at(-1)!.n;
  }
}

function media(
  { sql }: Chapter,
  { place }: From<"media">,
  { requestId, chatId, kind, before }: CommandOf<"media">,
): MessagesEvent {
  const from = before === null ? undefined : numberOf(sql, place, before);
  const page =
    kind === "links"
      ? linksBefore(sql, place, from)
      : { items: [], more: false };
  return { type: "media", requestId, chatId, ...page };
}

/** A chat's links, newest first. */
export default {
  name: "media",
  steps: {
    links: `CREATE INDEX messages_with_links ON messages (chat_id, n)
      WHERE ${MAY_HAVE_A_LINK}`,
  },
  commands: { media },
} satisfies Part;
