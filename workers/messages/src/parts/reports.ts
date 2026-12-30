import type {
  CallAnswer,
  CallBody,
} from "../../../../lib/messages/contract.ts";
import { fileKey } from "../../../../lib/messages/files.ts";
import { hideMessage, isGone, wordsErased } from "../changing.ts";
import type { Chapter, Part } from "../part.ts";
import {
  addressesOf,
  bytesOf,
  countSpace,
  eraseFiles,
  FILE_COLUMNS,
  filesOf,
  workOnFiles,
  type FileRow,
} from "../storage.ts";
import { knowsOf } from "../unseen.ts";
import {
  asWordedFor,
  cardOf,
  goneOf,
  MESSAGE_COLUMNS,
  pollOf,
  type MessageRow,
} from "../view.ts";
import { visible, type Visible } from "../visible.ts";

type Reported = CallAnswer<"report">["messages"][number];

/** How many messages before the reported one go with it. */
const BEFORE = 10;

/** The same whatever the reason, so it never says a message or a chat is there. */
const notFound = (): CallAnswer<"report"> => ({ found: false, messages: [] });

/**
 * These messages as the reporter's screen showed them: each listed one with
 * the words it had at the edit time shown, and none of a later edit.
 */
function asSeen(
  sql: SqlStorage,
  { chatId }: Visible,
  rows: readonly MessageRow[],
  seenEdits: Readonly<Record<string, number | null>>,
): MessageRow[] {
  const listed = rows.filter((row) => row.id in seenEdits);
  if (listed.length === 0) return [...rows];
  const wordings = sql
    .exec<{
      message_id: string;
      at: number;
      text: string | null;
      mentions: string | null;
    }>(
      `SELECT message_id, at, text, mentions FROM earlier_wording
       WHERE chat_id = ? AND message_id IN (SELECT value FROM json_each(?))
       ORDER BY at`,
      chatId,
      JSON.stringify(listed.map((row) => row.id)),
    )
    .toArray();
  return rows.map((row) => {
    if (!(row.id in seenEdits)) return row;
    const shown = seenEdits[row.id];
    const theirs = wordings.filter((one) => one.message_id === row.id);
    // Each row is what it said until then, so the first to end after the
    // screen's edit is what the screen showed. None: it hasn't changed since.
    const ended = theirs.filter((one) => shown !== null && one.at <= shown);
    const next = theirs[ended.length];
    if (!next) return row;
    return {
      ...row,
      text: next.text,
      mentions: next.mentions,
      edited_at: ended.at(-1)?.at ?? null,
    };
  });
}

/** What each of these said before each edit this person could see, oldest first. */
function earlierWording(
  sql: SqlStorage,
  { chatId, outSince }: Visible,
  rows: readonly MessageRow[],
  seenEdits: Readonly<Record<string, number | null>>,
): Map<string, Reported["earlier"]> {
  const shownUntil = new Map(
    rows
      .filter((row) => row.id in seenEdits)
      .map((row) => [row.id, row.edited_at ?? -Infinity]),
  );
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
    if (at <= (shownUntil.get(message_id) ?? Infinity))
      earlier.get(message_id)!.push({ text: text ?? "", until: at });
  return earlier;
}

/** Has a report keep copies of its own, which last as long as it does. */
function copyFiles(
  chapter: Chapter,
  reportId: string,
  chatId: string,
  files: readonly FileRow[],
): void {
  const { sql } = chapter;
  for (const file of files) {
    const { rowsWritten } = sql.exec(
      `INSERT INTO report_files
         (report_id, file_id, chat_id, name, type, size, small_type, small_size)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      reportId,
      file.id,
      chatId,
      file.name,
      file.type,
      file.size,
      file.small_type,
      file.small_size,
    );
    if (rowsWritten > 0) countSpace(sql, bytesOf(file));
  }
  if (files.length > 0) workOnFiles(chapter);
}

type ReportFile = Omit<FileRow, "kind" | "width" | "height">;
const REPORT_COLUMNS =
  "file_id AS id, name, type, size, small_type, small_size";

/** Addresses for a report's own copies. HQ asks only for someone who may open it. */
function reportLinks(
  chapter: Chapter,
  reportId: string,
  { fileIds }: CallBody<"report-links">,
): CallAnswer<"report-links"> {
  const copies = new Map(
    chapter.sql
      .exec<ReportFile>(
        `SELECT ${REPORT_COLUMNS} FROM report_files WHERE report_id = ? AND copied = 1`,
        reportId,
      )
      .toArray()
      .map((file) => [file.id, file]),
  );
  return {
    files: [...new Set(fileIds)].map((id) => {
      const file = copies.get(id);
      return {
        id,
        addresses: file
          ? addressesOf(chapter, { of: "report", about: reportId }, file)
          : null,
      };
    }),
  };
}

function deleteReport(chapter: Chapter, reportId: string): { ok: true } {
  const { sql } = chapter;
  const copies = sql
    .exec<ReportFile>(
      `SELECT ${REPORT_COLUMNS} FROM report_files WHERE report_id = ?`,
      reportId,
    )
    .toArray();
  sql.exec("DELETE FROM report_files WHERE report_id = ?", reportId);
  eraseFiles(
    chapter,
    copies.map((file) => ({
      key: fileKey({ of: "report", about: reportId, id: file.id }),
      bytes: bytesOf(file),
    })),
  );
  sql.exec("DELETE FROM removed_for_reports WHERE report_id = ?", reportId);
  return { ok: true };
}

/**
 * A copy of a message and the 10 before it, for HQ to keep. It reads as the
 * reporter and never as HQ: nothing they couldn't read is ever in it.
 */
function report(
  chapter: Chapter,
  chatId: string,
  { reportId, messageId, reporterId, photoId, seenEdits }: CallBody<"report">,
): CallAnswer<"report"> {
  const { sql } = chapter;
  const place = visible(sql, reporterId, chatId);
  if (!place) return notFound();
  if (messageId === null) {
    if (!knowsOf(sql, place)) return notFound();
    // HQ knows when each photo was set, so which one this reporter saw. One
    // that's been replaced since is still copied while it's kept.
    if (photoId !== null)
      copyFiles(
        chapter,
        reportId,
        chatId,
        sql
          .exec<FileRow>(
            `SELECT ${FILE_COLUMNS} FROM chat_photos
             WHERE chat_id = ? AND id = ?`,
            chatId,
            photoId,
          )
          .toArray(),
      );
    return { found: true, messages: [] };
  }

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
  const rows = asWordedFor(
    sql,
    place,
    asSeen(sql, place, [...before.reverse(), reported], seenEdits ?? {}),
  );
  const earlier = earlierWording(
    sql,
    place,
    rows.filter((row) => !wordsErased(row, now)),
    seenEdits ?? {},
  );
  const files = filesOf(
    sql,
    chatId,
    rows.filter((row) => !wordsErased(row, now)).map((row) => row.id),
  );
  copyFiles(chapter, reportId, chatId, files);
  return {
    found: true,
    messages: rows.map((row): Reported => {
      const erased = wordsErased(row, now);
      const card = erased ? null : cardOf(row);
      const poll = erased ? null : pollOf(row);
      return {
        id: row.id,
        from: row.sender_id!,
        at: row.sent_at,
        text: erased ? "" : (row.text ?? ""),
        earlier: earlier.get(row.id) ?? [],
        gone: goneOf(row),
        eventId: card?.kind === "event" ? card.eventId : null,
        poll: poll && { options: poll.options },
        files: files
          .filter((file) => file.message_id === row.id)
          .map(({ id, name, type, size }) => ({ id, name, type, size })),
      };
    }),
  };
}

/**
 * Takes a reported message from every screen. Nothing sent says who did it or
 * that it was reported. It's kept which report it was for, so HQ can ask again
 * when an answer is lost, and still save who removed it.
 */
function removeReported(
  chapter: Chapter,
  chatId: string,
  { reportId, messageId }: CallBody<"remove-reported">,
): CallAnswer<"remove-reported"> {
  const { sql } = chapter;
  // Whoever removes it isn't in the chat, so it's found by its chat alone.
  const [row] = sql.exec<MessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM messages
     WHERE id = ? AND chat_id = ? AND kind = 'message'`,
    messageId,
    chatId,
  );
  if (!row) return { removed: false };
  if (isGone(row)) {
    const forThis = sql
      .exec(
        `SELECT 1 FROM removed_for_reports
         WHERE chat_id = ? AND message_id = ? AND report_id = ?`,
        chatId,
        messageId,
        reportId,
      )
      .toArray();
    return { removed: forThis.length > 0 };
  }
  hideMessage(chapter, chatId, row, "removed_at");
  sql.exec(
    "INSERT INTO removed_for_reports (chat_id, message_id, report_id) VALUES (?, ?, ?)",
    chatId,
    messageId,
    reportId,
  );
  return { removed: true };
}

/** HQ's calls about reports. The words are HQ's to keep, and the files are kept here. */
export default {
  name: "reports",
  steps: {
    "removed-for-reports": `CREATE TABLE removed_for_reports (
      chat_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      report_id TEXT NOT NULL,
      PRIMARY KEY (chat_id, message_id)
    ) WITHOUT ROWID`,
  },
  calls: {
    report,
    "remove-reported": removeReported,
    "report-links": reportLinks,
    "delete-report": deleteReport,
    reports: ({ sql }) => ({
      reportIds: sql
        .exec<{ id: string }>(
          "SELECT DISTINCT report_id AS id FROM report_files",
        )
        .toArray()
        .map((row) => row.id),
    }),
  },
  erased: {
    message: ({ sql }, chatId, messageId) =>
      void sql.exec(
        "DELETE FROM removed_for_reports WHERE chat_id = ? AND message_id = ?",
        chatId,
        messageId,
      ),
    chat: ({ sql }, chatId) =>
      void sql.exec(
        "DELETE FROM removed_for_reports WHERE chat_id = ?",
        chatId,
      ),
  },
} satisfies Part;
