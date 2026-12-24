import {
  awayKey,
  fileKey,
  SEND_MS,
  type Copy,
} from "../../../../lib/messages/files.ts";
import {
  LIMITS,
  type CommandOf,
  type MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import { whyNot } from "../../../../lib/messages/may.ts";
import { isGone, KEPT_MS, tellChanged } from "../changing.ts";
import { Refused, type Chapter, type From, type Part } from "../part.ts";
import {
  addressOf,
  bytesOf,
  countSpace,
  dropUploads,
  eraseFiles,
  failedUpload,
  FILE_COLUMNS,
  FILE_WORK,
  filesOf,
  HOLDS,
  homeOf,
  isStored,
  spaceLeft,
  triesAfter,
  uploadOf,
  viewOf,
  workOnFiles,
  type FileRow,
  type SentFile,
  type Upload,
} from "../storage.ts";
import { MESSAGE_COLUMNS, type MessageRow } from "../view.ts";
import type { Visible } from "../visible.ts";
import { asked } from "./sending.ts";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const UNSENT = "unsent-files";
const COUNT = "count-files";
const OLD_PHOTO = "old-chat-photo";

/** Whether an id was given to a file before, sent or not. */
const isTaken = (sql: SqlStorage, id: string): boolean =>
  ["uploads", "files", "chat_photos"].some(
    (table) =>
      sql.exec(`SELECT 1 FROM ${table} WHERE id = ?`, id).toArray().length > 0,
  );

/** Gives each file a place and the address to send it to. */
function attach(
  chapter: Chapter,
  { memberId, place }: From<"attach">,
  { requestId, chatId, files, chatPhoto }: CommandOf<"attach">,
): MessagesEvent {
  const { sql, later } = chapter;
  const { person, chat } = asked(sql, place);
  const why = chatPhoto
    ? whyNot(person, chat, "edit")
    : (whyNot(person, chat, "write") ?? whyNot(person, chat, "add"));
  if (why) throw new Refused(why);
  if (chatPhoto && (files.length > 1 || files[0]!.kind !== "photo"))
    throw new Refused("bad-request");

  // Only an upload of their own is ever tried again. One that's gone since is
  // like none.
  for (const { insteadOf: id } of files) {
    if (id === undefined || !isTaken(sql, id)) continue;
    const before = uploadOf(sql, id);
    if (before?.sender_id !== memberId || before.chat_id !== chatId)
      throw new Refused("bad-request");
  }
  const failed = files.map(({ insteadOf: id }) =>
    failedUpload(sql, { memberId, chatId, id }),
  );
  dropUploads(
    chapter,
    failed.filter((one) => one !== null),
  );
  const now = Date.now();
  const rows = files.map((file, i): Upload => {
    if (isTaken(sql, file.id)) throw new Refused("bad-request");
    const photo = file.kind === "photo" ? file : null;
    return {
      id: file.id,
      chat_id: chatId,
      sender_id: memberId,
      chat_photo: chatPhoto ? 1 : 0,
      kind: file.kind,
      name: file.name,
      type: file.type,
      size: file.size,
      width: photo?.width ?? null,
      height: photo?.height ?? null,
      small_type: photo?.small.type ?? null,
      small_size: photo?.small.size ?? null,
      used: 0,
      stored: 0,
      created_at: now,
      again: triesAfter(failed[i]!),
    };
  });
  const bytes = rows.reduce((sum, row) => sum + bytesOf(row), 0);
  if (bytes > spaceLeft(sql)) throw new Refused("space-full");
  for (const row of rows)
    sql.exec(
      `INSERT INTO uploads (${Object.keys(row).join()})
       VALUES (${Object.keys(row)
         .map(() => "?")
         .join()})`,
      ...Object.values(row),
    );
  countSpace(sql, bytes);
  // At fixed times, so many files leave one note.
  later((Math.floor((now + DAY) / HOUR) + 1) * HOUR, UNSENT, "");

  const until = now + SEND_MS;
  const put = (row: Upload, copy: Copy) =>
    addressOf(chapter, {
      method: "PUT",
      key: fileKey({ of: "chat", about: chatId, id: row.id }, copy),
      until,
      size: copy === "small" ? row.small_size! : row.size,
      type: copy === "small" ? row.small_type! : row.type,
      name: row.name,
      download: false,
    });
  return {
    type: "attached",
    requestId,
    files: rows.map((row) => ({
      id: row.id,
      put: put(row, "full"),
      putSmall: row.small_type === null ? null : put(row, "small"),
      until,
    })),
  };
}

/**
 * Makes these files part of a message that's being saved. All of them have to
 * be this sender's, sent for this chat, in no other message, and in the bucket.
 * Answers what the message holds, for its own row.
 */
export function putInMessage(
  { sql }: Chapter,
  { memberId, chatId }: Pick<Visible, "memberId" | "chatId">,
  messageId: string,
  fileIds: readonly string[],
): number {
  let holds = 0;
  for (const [position, id] of fileIds.entries()) {
    const upload = uploadOf(sql, id);
    if (
      !upload ||
      upload.sender_id !== memberId ||
      upload.chat_id !== chatId ||
      upload.chat_photo === 1 ||
      !isStored(upload)
    )
      throw new Refused("bad-request");
    sql.exec(
      `INSERT INTO files (chat_id, message_id, position, place, ${FILE_COLUMNS})
       SELECT chat_id, ?, ?, 'here', ${FILE_COLUMNS} FROM uploads WHERE id = ?`,
      messageId,
      position,
      id,
    );
    sql.exec("DELETE FROM uploads WHERE id = ?", id);
    holds |= upload.kind === "photo" ? HOLDS.photos : HOLDS.files;
  }
  return holds;
}

/** New addresses for files whose old ones ended, only of messages they may read. */
function links(
  chapter: Chapter,
  { place }: From<"links">,
  { requestId, chatId, fileIds }: CommandOf<"links">,
): MessagesEvent {
  const ids = [...new Set(fileIds)];
  const found = new Map(
    chapter.sql
      .exec<SentFile>(
        `SELECT files.message_id, place, ${FILE_COLUMNS.replaceAll(/\w+/g, "files.$&")}
         FROM files JOIN (
           SELECT id AS shown FROM messages
           WHERE ${place.where} AND deleted_at IS NULL AND removed_at IS NULL
         ) ON shown = files.message_id
         WHERE files.chat_id = ? AND files.kind <> 'link'
           AND files.id IN (SELECT value FROM json_each(?))`,
        ...place.values(),
        chatId,
        JSON.stringify(ids),
      )
      .toArray()
      .map((file) => [file.id, file]),
  );
  return {
    type: "links",
    requestId,
    files: ids.map((id) => {
      const file = found.get(id);
      return {
        id,
        addresses: file ? viewOf(chapter, chatId, file).addresses : null,
      };
    }),
  };
}

// ---- A chat's own photo ----

type OldPhoto = { chatId: string; id: string };

/**
 * Makes a photo that was sent for a chat the one it shows, or shows none. The
 * one before it goes out of reach, and is erased after 14 days, as a deleted
 * message's are. HQ says which it is; one that isn't there is never shown.
 */
export function showChatPhoto(
  chapter: Chapter,
  chatId: string,
  photoId: string | null,
): void {
  const { sql, later } = chapter;
  const [old] = sql.exec<{ id: string }>(
    "SELECT id FROM chat_photos WHERE chat_id = ? AND place = 'here'",
    chatId,
  );
  if (old?.id === photoId) return;
  if (old) {
    sql.exec(
      "UPDATE chat_photos SET place = 'leaving' WHERE chat_id = ? AND id = ?",
      chatId,
      old.id,
    );
    const gone: OldPhoto = { chatId, id: old.id };
    later(Date.now() + KEPT_MS, OLD_PHOTO, JSON.stringify(gone));
    workOnFiles(chapter);
  }
  const upload = photoId === null ? null : uploadOf(sql, photoId);
  if (upload?.chat_id !== chatId || !upload.chat_photo || !isStored(upload))
    return;
  sql.exec(
    `INSERT INTO chat_photos (chat_id, place, ${FILE_COLUMNS})
     SELECT chat_id, 'here', ${FILE_COLUMNS} FROM uploads WHERE id = ?`,
    upload.id,
  );
  sql.exec("DELETE FROM uploads WHERE id = ?", upload.id);
}

/** Forgets some of a chat's photos, and erases them. */
function eraseChatPhotos(chapter: Chapter, chatId: string, id?: string): void {
  const { sql } = chapter;
  const which = `chat_id = ? ${id === undefined ? "" : "AND id = ? AND place <> 'here'"}`;
  const values = id === undefined ? [chatId] : [chatId, id];
  const rows = sql
    .exec<FileRow>(
      `SELECT ${FILE_COLUMNS} FROM chat_photos WHERE ${which}`,
      ...values,
    )
    .toArray();
  sql.exec(`DELETE FROM chat_photos WHERE ${which}`, ...values);
  eraseOf(chapter, chatId, rows);
}

// ---- What's done in the bucket, from `due` ----

const eraseOf = (chapter: Chapter, chatId: string, rows: readonly FileRow[]) =>
  eraseFiles(
    chapter,
    rows.map((row) => ({
      key: fileKey(homeOf(chatId, row)),
      bytes: bytesOf(row),
    })),
  );

/**
 * How much is asked of the bucket in one go. Cloudflare stops a run that asks
 * for too much, so the rest gets a run of its own. It's enough for a message
 * with as many photos as one can have.
 */
const ASKS = 5 * LIMITS.files;
/** How many files at a time: each has one connection open to read, one to write. */
const TOGETHER = 3;

const COPIES: readonly Copy[] = ["full", "small"];

async function copy(
  bucket: R2Bucket,
  from: string,
  to: string,
): Promise<boolean> {
  const object = await bucket.get(from);
  if (!object) return false;
  await bucket.put(to, object.body, { httpMetadata: object.httpMetadata });
  return true;
}

/** Moves deleted messages' files, and chats' old photos, to where no address leads. */
async function moveAway(
  { sql, bucket }: Chapter,
  asks: number,
): Promise<number> {
  for (const table of ["files", "chat_photos"] as const) {
    const rows = sql
      .exec<{ chat_id: string } & Pick<FileRow, "id" | "kind">>(
        `SELECT chat_id, id, kind FROM ${table} WHERE place = 'leaving' LIMIT ?`,
        Math.ceil(asks / 5),
      )
      .toArray();
    const move = async ({ chat_id, id, kind }: (typeof rows)[number]) => {
      const home = homeOf(chat_id, { id, kind });
      const keys = COPIES.map((one) => fileKey(home, one));
      for (const key of keys) await copy(bucket, key, awayKey(key));
      await bucket.delete(keys);
      sql.exec(
        `UPDATE ${table} SET place = 'away' WHERE id = ? AND place = 'leaving'`,
        id,
      );
    };
    for (let i = 0; i < rows.length; i += TOGETHER)
      await Promise.all(rows.slice(i, i + TOGETHER).map(move));
    asks -= 5 * rows.length;
    if (asks <= 0) return 0;
  }
  return asks;
}

/** Copies what a report is about, before any of it may be erased. */
async function copyForReports(
  { sql, bucket }: Chapter,
  asks: number,
): Promise<number> {
  const rows = sql
    .exec<{ report_id: string; file_id: string; chat_id: string }>(
      "SELECT report_id, file_id, chat_id FROM report_files WHERE copied = 0 LIMIT ?",
      Math.ceil(asks / 6),
    )
    .toArray();
  for (const { report_id, file_id, chat_id } of rows) {
    const from = COPIES.map((one) =>
      fileKey({ of: "chat", about: chat_id, id: file_id }, one),
    );
    const to = COPIES.map((one) =>
      fileKey({ of: "report", about: report_id, id: file_id }, one),
    );
    let found = false;
    for (const [i, key] of from.entries()) {
      const there =
        (await copy(bucket, key, to[i]!)) ||
        (await copy(bucket, awayKey(key), to[i]!));
      if (i === 0) found = there;
    }
    asks -= 6;
    const { rowsWritten } = sql.exec(
      "UPDATE report_files SET copied = ? WHERE report_id = ? AND file_id = ?",
      found ? 1 : -1,
      report_id,
      file_id,
    );
    // The report was deleted meanwhile.
    if (rowsWritten === 0) await bucket.delete(to);
  }
  return asks;
}

/** Finds out where the files are that came back with a restored chat. */
async function lookFor(chapter: Chapter, asks: number): Promise<number> {
  const { sql, bucket } = chapter;
  const rows = sql
    .exec<
      { chat_id: string; message_id: string } & Pick<FileRow, "id" | "kind">
    >(
      `SELECT files.chat_id, message_id, files.id, files.kind FROM files
       JOIN messages ON messages.id = message_id
       WHERE place = 'unknown' LIMIT ?`,
      Math.ceil(asks / 2),
    )
    .toArray();
  for (const { chat_id, message_id, id, kind } of rows) {
    const key = fileKey(homeOf(chat_id, { id, kind }));
    const here = (await bucket.head(key)) !== null;
    const away = !here && (await bucket.head(awayKey(key))) !== null;
    asks -= 2;
    const [row] = sql.exec<MessageRow>(
      `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ?`,
      message_id,
    );
    if (!row) continue;
    sql.exec(
      "UPDATE files SET place = ? WHERE id = ? AND place = 'unknown'",
      here ? (isGone(row) ? "leaving" : "here") : away ? "away" : "gone",
      id,
    );
    if (here && !isGone(row)) tellChanged(chapter, chat_id, row);
  }
  return asks;
}

/** Erases what nothing records any more, once no report waits for its copy. */
async function erase({ sql, bucket }: Chapter): Promise<void> {
  const keys = sql
    .exec<{ key: string }>(
      `SELECT key FROM erasing WHERE NOT EXISTS (
         SELECT 1 FROM report_files
         WHERE copied = 0 AND 'c/' || chat_id || '/' || file_id = key)
       LIMIT 250`,
    )
    .toArray()
    .map((row) => row.key);
  if (keys.length === 0) return;
  // Wherever it had got to, and its small copy: one that isn't there is no harm.
  await bucket.delete(
    keys
      .flatMap((key) => [key, `${key}/s`])
      .flatMap((key) => [key, awayKey(key)]),
  );
  sql.exec(
    "DELETE FROM erasing WHERE key IN (SELECT value FROM json_each(?))",
    JSON.stringify(keys),
  );
}

const isLeft = (sql: SqlStorage): boolean =>
  sql
    .exec<{ left: number }>(
      `SELECT EXISTS (SELECT 1 FROM files WHERE place = 'leaving')
         OR EXISTS (SELECT 1 FROM chat_photos WHERE place = 'leaving')
         OR EXISTS (SELECT 1 FROM report_files WHERE copied = 0)
         OR EXISTS (SELECT 1 FROM files JOIN messages ON messages.id = message_id
           WHERE place = 'unknown')
         OR EXISTS (SELECT 1 FROM erasing) AS left`,
    )
    .one().left === 1;

async function work(chapter: Chapter): Promise<void> {
  let asks = await moveAway(chapter, ASKS);
  if (asks > 0) asks = await copyForReports(chapter, asks);
  if (asks > 0) asks = await lookFor(chapter, asks);
  if (asks > 0) await erase(chapter);
  // A moment later: the note this came from is only taken off once it's done.
  if (isLeft(chapter.sql)) chapter.later(Date.now() + 1, FILE_WORK, "");
}

/** Lets go of files whose message was never sent. */
function eraseUnsent(chapter: Chapter): void {
  dropUploads(
    chapter,
    chapter.sql
      .exec<Upload>(
        "SELECT * FROM uploads WHERE created_at <= ?",
        Date.now() - DAY,
      )
      .toArray(),
  );
}

/** How far a count has got: where the bucket's list goes on, and the bytes so far. */
type Counted = { cursor?: string; bytes: number };
const PAGES = 10;

/**
 * Counts again how much room the files take, from the bucket's own list, and
 * erases what has no record once it's a day old: until then it may be on its way.
 */
async function count(chapter: Chapter, what: string): Promise<void> {
  const { sql, bucket, later } = chapter;
  const now = Date.now();
  // Noted first, so a run that fails doesn't end the days.
  if (what === "") later((Math.floor(now / DAY) + 1) * DAY, COUNT, "");
  const sofar: Counted = what === "" ? { bytes: 0 } : JSON.parse(what);
  const known = new Set<string>();
  // One at a time: Cloudflare takes no more than five in one question.
  for (const kept of [
    "id AS key FROM uploads",
    "id AS key FROM files",
    "id AS key FROM chat_photos",
    "report_id || '/' || file_id AS key FROM report_files",
    "file_id AS key FROM report_files WHERE copied = 0",
  ])
    for (const { key } of sql.exec<{ key: string }>(`SELECT ${kept}`))
      known.add(key);
  // On their way out, and their room is free already.
  const going = new Set(
    sql
      .exec<{ key: string }>("SELECT key FROM erasing")
      .toArray()
      .map((row) => row.key),
  );
  let { cursor } = sofar;
  for (let page = 0; page < PAGES; page += 1) {
    const found = await bucket.list({ cursor });
    const strays: string[] = [];
    for (const { key, size, uploaded } of found.objects) {
      const [, file = "", part, about, id = ""] =
        /^(?:k\/)?(([crl])\/(?:([^/]+)\/)?([^/]+?))(?:\/s)?$/.exec(key) ?? [];
      if (going.has(file)) continue;
      const isKnown = known.has(part === "r" ? `${about}/${id}` : id);
      if (!isKnown && uploaded.getTime() < now - DAY) strays.push(key);
      else sofar.bytes += size;
    }
    if (strays.length > 0) await bucket.delete(strays);
    if (!found.truncated) {
      // Places still waiting for their file have their room, too.
      const { waiting } = sql
        .exec<{ waiting: number }>(
          `SELECT COALESCE(SUM(
             CASE WHEN stored & 1 = 0 THEN size ELSE 0 END +
             CASE WHEN stored & 2 = 0 THEN COALESCE(small_size, 0) ELSE 0 END
           ), 0) AS waiting FROM uploads`,
        )
        .one();
      sql.exec("UPDATE space SET bytes = ?", sofar.bytes + waiting);
      return;
    }
    cursor = found.cursor;
  }
  later(
    now,
    COUNT,
    JSON.stringify({ cursor, bytes: sofar.bytes } satisfies Counted),
  );
}

const FILE = `id TEXT NOT NULL,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT,
      size INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      small_type TEXT,
      small_size INTEGER`;

/** Photos and files: sending them, showing them, and the room they take. */
export default {
  name: "files",
  steps: {
    // A place asked for, until its message is sent: few rows at any time, so
    // finding those nobody sent reads nothing else.
    uploads: `CREATE TABLE uploads (
      ${FILE},
      chat_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      chat_photo INTEGER NOT NULL,
      used INTEGER NOT NULL,
      stored INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (id)
    ) WITHOUT ROWID`,
    // What messages hold. A link is one too, after the files, for its picture
    // and for the list of a chat's links.
    files: `CREATE TABLE files (
      chat_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      ${FILE},
      place TEXT NOT NULL,
      PRIMARY KEY (chat_id, message_id, position)
    ) WITHOUT ROWID;
    CREATE UNIQUE INDEX files_by_id ON files (id);
    CREATE INDEX files_leaving ON files (id) WHERE place = 'leaving';
    CREATE INDEX files_unknown ON files (id) WHERE place = 'unknown'`,
    // The pictures of links' cards, to find the old ones without the rest.
    "link-pictures":
      "CREATE INDEX files_links ON files (message_id) WHERE kind = 'link'",
    "chat-photos": `CREATE TABLE chat_photos (
      chat_id TEXT NOT NULL,
      ${FILE},
      place TEXT NOT NULL,
      PRIMARY KEY (chat_id, id)
    ) WITHOUT ROWID`,
    // The copies a report keeps: 0 until it's copied, then 1, or -1 when it was
    // in the bucket no more.
    "report-files": `CREATE TABLE report_files (
      report_id TEXT NOT NULL,
      file_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      size INTEGER NOT NULL,
      small_type TEXT,
      small_size INTEGER,
      copied INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (report_id, file_id)
    ) WITHOUT ROWID`,
    erasing: "CREATE TABLE erasing (key TEXT PRIMARY KEY) WITHOUT ROWID",
    // How much room all of it takes. Kept, because the object forgets what's in
    // memory each time it sleeps, and adding it up reads every row there is.
    space: `CREATE TABLE space (
      one INTEGER PRIMARY KEY CHECK (one = 1),
      bytes INTEGER NOT NULL
    );
    INSERT INTO space (one, bytes) VALUES (1, 0)`,
    "tried-again":
      "ALTER TABLE uploads ADD COLUMN again INTEGER NOT NULL DEFAULT 0",
    "first-count": `INSERT INTO due (at, kind, what)
      VALUES ((unixepoch() / 86400 + 1) * 86400000, '${COUNT}', '')`,
  },
  commands: { attach, links },
  due: {
    [FILE_WORK]: work,
    [UNSENT]: eraseUnsent,
    [COUNT]: count,
    [OLD_PHOTO]: (chapter, what) => {
      const { chatId, id } = JSON.parse(what) as OldPhoto;
      eraseChatPhotos(chapter, chatId, id);
    },
  },
  fill(chapter, { chatId }, messages, once) {
    const shown = messages.filter((one) => !one.gone);
    if (shown.length === 0) return;
    const ids = shown.map((one) => one.id);
    // The addresses are the same for everyone, so they're made once.
    const files = once(`files ${ids.join()}`, () =>
      filesOf(chapter.sql, chatId, ids).map((file) => ({
        messageId: file.message_id,
        view: viewOf(chapter, chatId, file),
      })),
    );
    for (const message of shown)
      message.files = files
        .filter((file) => file.messageId === message.id)
        .map((file) => file.view)
        .slice(0, LIMITS.files);
  },
  erased: {
    message: (chapter, chatId, messageId) => {
      const { sql } = chapter;
      const rows = sql
        .exec<FileRow>(
          `SELECT ${FILE_COLUMNS} FROM files
           WHERE chat_id = ? AND message_id = ?`,
          chatId,
          messageId,
        )
        .toArray();
      if (rows.length === 0) return;
      sql.exec(
        "DELETE FROM files WHERE chat_id = ? AND message_id = ?",
        chatId,
        messageId,
      );
      eraseOf(chapter, chatId, rows);
    },
    // Those of their messages went with each message.
    member: (chapter, memberId) =>
      dropUploads(
        chapter,
        chapter.sql
          .exec<Upload>("SELECT * FROM uploads WHERE sender_id = ?", memberId)
          .toArray(),
      ),
    chat: (chapter, chatId) => {
      dropUploads(
        chapter,
        chapter.sql
          .exec<Upload>("SELECT * FROM uploads WHERE chat_id = ?", chatId)
          .toArray(),
      );
      eraseChatPhotos(chapter, chatId);
    },
  },
} satisfies Part;
