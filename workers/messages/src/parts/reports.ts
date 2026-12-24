import type {
  CallAnswer,
  CallBody,
} from "../../../../lib/messages/contract.ts";
import { hideMessage, isGone, wordsErased } from "../changing.ts";
import type { Chapter, Part } from "../part.ts";
import { knowsOf } from "../unseen.ts";
import {
  asWordedFor,
  cardOf,
  goneOf,
  MESSAGE_COLUMNS,
  type MessageRow,
} from "../view.ts";
import { visible, type Visible } from "../visible.ts";

type Reported = CallAnswer<"report">["messages"][number];

/** How many messages before the reported one go with it. */
const BEFORE = 10;

/** The same whatever the reason, so it never says a message or a chat is there. */
const notFound = (): CallAnswer<"report"> => ({ found: false, messages: [] });

/** What each of these said before each edit this person could see, oldest first. */
function earlierWording(
  sql: SqlStorage,
  { chatId, outSince }: Visible,
  rows: readonly MessageRow[],
): Map<string, Reported["earlier"]> {
  const earlier = new Map(
    rows.map((row) => [row.id, [] as Reported["earlier"]]),
  );
  const kept = sql.exec<{
    message_id: string;
    at: number;
    text: string | null;
  }>(
    `SELECT message_id, at, text FROM earlier_wording
     WHERE chat_id = ? AND message_id IN (SELECT value FROM json_each(?))
       AND at < ?
     ORDER BY at`,
    chatId,
    JSON.stringify([...earlier.keys()]),
    outSince ?? Number.MAX_SAFE_INTEGER,
  );
  for (const { message_id, at, text } of kept)
    earlier.get(message_id)!.push({ text: text ?? "", until: at });
  return earlier;
}

/**
 * A copy of a message and the 10 before it, for HQ to keep. It reads as the
 * reporter and never as HQ: nothing they couldn't read is ever in it.
 */
function report(
  { sql }: Chapter,
  chatId: string,
  { messageId, reporterId }: CallBody<"report">,
): CallAnswer<"report"> {
  const place = visible(sql, reporterId, chatId);
  if (!place) return notFound();
  if (messageId === null)
    return knowsOf(sql, place) ? { found: true, messages: [] } : notFound();

  const { where, values } = place;
  const now = Date.now();
  const [reported] = sql.exec<MessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM messages
     WHERE id = ? AND kind = 'message' AND ${where}`,
    messageId,
    ...values(),
  );
  if (!reported || wordsErased(reported, now)) return notFound();
  const before = sql
    .exec<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages
       WHERE ${where} AND kind = 'message' ORDER BY n DESC LIMIT ${BEFORE}`,
      ...values({ before: reported.n }),
    )
    .toArray();
  const rows = asWordedFor(sql, place, [...before.reverse(), reported]);
  const earlier = earlierWording(
    sql,
    place,
    rows.filter((row) => !wordsErased(row, now)),
  );
  return {
    found: true,
    messages: rows.map((row): Reported => {
      const erased = wordsErased(row, now);
      const card = erased ? null : cardOf(row);
      return {
        id: row.id,
        from: row.sender_id!,
        at: row.sent_at,
        text: erased ? "" : (row.text ?? ""),
        earlier: earlier.get(row.id) ?? [],
        gone: goneOf(row),
        eventId: card?.kind === "event" ? card.eventId : null,
        poll: null,
        files: [],
      };
    }),
  };
}

/**
 * Takes a reported message from every screen. Nothing sent says who did it or
 * that it was reported.
 */
function removeReported(
  chapter: Chapter,
  chatId: string,
  { messageId }: CallBody<"remove-reported">,
): CallAnswer<"remove-reported"> {
  // Whoever removes it isn't in the chat, so it's found by its chat alone.
  const [row] = chapter.sql.exec<MessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM messages
     WHERE id = ? AND chat_id = ? AND kind = 'message'`,
    messageId,
    chatId,
  );
  if (!row || isGone(row)) return { removed: false };
  hideMessage(chapter, chatId, row, "removed_at");
  return { removed: true };
}

/**
 * HQ's calls about reports. The service has no photos or files yet, so it keeps
 * nothing of its own for a report.
 */
export default {
  name: "reports",
  calls: {
    report,
    "remove-reported": removeReported,
    "report-links": (_chapter, _reportId, { fileIds }) => ({
      files: [...new Set(fileIds)].map((id) => ({ id, addresses: null })),
    }),
    "delete-report": () => ({ ok: true }),
    reports: () => ({ reportIds: [] }),
  },
} satisfies Part;
