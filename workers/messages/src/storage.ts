import { createHmac, hkdfSync } from "node:crypto";
import {
  fileKey,
  filePath,
  shownUntil,
  type Copy,
  type FileHome,
} from "../../../lib/messages/files.ts";
import {
  LIMITS,
  type CommandOf,
  type FileView,
} from "../../../lib/messages/contract.ts";
import { grantText, type FileGrant } from "../../../lib/messages/sign.ts";
import type { Chapter } from "./part.ts";

// The record of every photo and file: which there are, where each one is, and
// how much room they take. The files themselves are in the bucket, which is
// changed only from `due`, one step at a time.

/**
 * Has the files' work done: what's to be moved, copied, looked for or erased.
 * It's done before the change that asked for it is answered.
 */
export const FILE_WORK = "file-work";
export const workOnFiles = ({ later }: Pick<Chapter, "later">) =>
  later(Date.now(), FILE_WORK, "");

// ---- Addresses ----

/**
 * The same signature `signFile` makes, without waiting: what a tab is sent is
 * made in one go, and Web Crypto only answers later.
 */
export function fileSigner(secret: string): (grant: FileGrant) => string {
  let key: Uint8Array | undefined;
  return (grant) => {
    key ??= new Uint8Array(hkdfSync("sha256", secret, "", "file", 32));
    return createHmac("sha256", key)
      .update(grantText(grant))
      .digest("base64url");
  };
}

/** The path that lets whoever has it do this one thing with a file. */
export const addressOf = (
  { signFile }: Pick<Chapter, "signFile">,
  grant: FileGrant,
): string => filePath(grant, signFile(grant));

/** What's known of a file, wherever it's kept. */
export type FileRow = {
  id: string;
  /** A link's picture is one, too. */
  kind: "photo" | "file" | "link";
  name: string;
  type: FileView["type"];
  size: number;
  width: number | null;
  height: number | null;
  small_type: FileView["type"] | null;
  small_size: number | null;
};
export const FILE_COLUMNS =
  "id, kind, name, type, size, width, height, small_type, small_size";

/** Addresses that show a file for 12 to 24 hours. */
export function addressesOf(
  chapter: Pick<Chapter, "signFile">,
  home: { of: "chat" | "report"; about: string } | { of: "link" },
  file: Omit<FileRow, "kind" | "type" | "width" | "height"> &
    // A link's picture can be a type that nobody may send.
    Pick<FileGrant, "type">,
): NonNullable<FileView["addresses"]> {
  const until = shownUntil(Date.now());
  const address = (copy: Copy, download: boolean) =>
    addressOf(chapter, {
      method: "GET",
      key: fileKey({ ...home, id: file.id }, copy),
      until,
      size: copy === "small" ? file.small_size! : file.size,
      type: copy === "small" ? file.small_type! : file.type,
      name: file.name,
      download,
    });
  return {
    full: address("full", false),
    small: file.small_type === null ? null : address("small", false),
    download: address("full", true),
    until,
  };
}

/** Where a chat's file is kept, and a link's picture, which is in no chat's part. */
export const homeOf = (
  chatId: string,
  { id, kind }: Pick<FileRow, "id" | "kind">,
): FileHome =>
  kind === "link" ? { of: "link", id } : { of: "chat", about: chatId, id };

// ---- The files of messages ----

/**
 * Where a message's file is: at its address, on its way out because its message
 * went, out of reach until it's erased, not looked for yet since a restore, or
 * in the bucket no more.
 */
export type FilePlace = "here" | "leaving" | "away" | "unknown" | "gone";

export type SentFile = FileRow & { message_id: string; place: FilePlace };

/**
 * What a message's own row says it holds, so a chat's photos and files are found
 * in the order of its messages, and nobody looks for those of one that has none.
 */
export const HOLDS = { photos: 1, files: 2 } as const;

/** The photos and files of these messages of a chat, in the order they were sent. */
export function filesOf(
  sql: SqlStorage,
  chatId: string,
  messageIds: readonly string[],
): SentFile[] {
  if (messageIds.length === 0) return [];
  // Each id as its own value: as one, SQLite reads a row more for each. A query
  // takes 100 at most, and no page has as many messages.
  return sql
    .exec<SentFile>(
      `SELECT message_id, place, ${FILE_COLUMNS} FROM files
       WHERE chat_id = ? AND message_id IN (${messageIds.map(() => "?").join()})
         AND kind <> 'link'
       ORDER BY message_id, position`,
      chatId,
      ...messageIds,
    )
    .toArray();
}

/** A message's file as it's shown. Only for someone who may read that message. */
export const viewOf = (
  chapter: Pick<Chapter, "signFile">,
  chatId: string,
  file: SentFile,
): FileView => ({
  id: file.id,
  kind: file.kind === "photo" ? "photo" : "file",
  name: file.name,
  type: file.type,
  size: file.size,
  width: file.width,
  height: file.height,
  addresses:
    file.place === "here"
      ? addressesOf(chapter, { of: "chat", about: chatId }, file)
      : null,
});

/** Takes a message's files out of reach. They're kept for reports until they're erased. */
export function filesLeave(
  chapter: Chapter,
  chatId: string,
  messageId: string,
): void {
  const { rowsWritten } = chapter.sql.exec(
    `UPDATE files SET place = 'leaving'
     WHERE chat_id = ? AND message_id = ? AND place = 'here'`,
    chatId,
    messageId,
  );
  if (rowsWritten > 0) workOnFiles(chapter);
}

// ---- Room ----

/** The most photos and files may take, until HQ says. */
const SPACE = 5e9;

/** How many bytes all that's kept takes, places asked for included. */
export const spaceUsed = (sql: SqlStorage): number =>
  sql.exec<{ bytes: number }>("SELECT bytes FROM space").one().bytes;

export const spaceLeft = (sql: SqlStorage): number =>
  (sql
    .exec<{ space_bytes: number | null }>("SELECT space_bytes FROM settings")
    .toArray()
    .at(0)?.space_bytes ?? SPACE) - spaceUsed(sql);

/** Counts what was added, or with less than nothing, what went. */
export function countSpace(sql: SqlStorage, bytes: number): void {
  if (bytes !== 0)
    sql.exec("UPDATE space SET bytes = MAX(0, bytes + ?)", bytes);
}

export const bytesOf = (file: {
  size: number;
  small_size: number | null;
}): number => file.size + (file.small_size ?? 0);

/**
 * Has files erased from the bucket, wherever they've got to, by the key of each.
 * Their record is gone already, and so is the room they took.
 */
export function eraseFiles(
  chapter: Chapter,
  files: readonly { key: string; bytes: number }[],
): void {
  const { sql } = chapter;
  if (files.length === 0) return;
  for (const { key } of files)
    sql.exec(
      "INSERT INTO erasing (key) VALUES (?) ON CONFLICT DO NOTHING",
      key,
    );
  countSpace(sql, -files.reduce((sum, file) => sum + file.bytes, 0));
  workOnFiles(chapter);
}

// ---- Places asked for, whose message isn't sent yet ----

export type Upload = FileRow & {
  chat_id: string;
  sender_id: string;
  /** It's for the chat itself, and goes in no message. */
  chat_photo: number;
  /** Which of its copies has been sent to its address (1 the file, 2 the small one). */
  used: number;
  /** Which of them are in the bucket. */
  stored: number;
  created_at: number;
  /** How many times it was tried again since it last counted against the day's limit. */
  again: number;
};

const BIT: Record<Copy, number> = { full: 1, small: 2 };

export const uploadOf = (sql: SqlStorage, id: string): Upload | null =>
  sql.exec<Upload>("SELECT * FROM uploads WHERE id = ?", id).toArray().at(0) ??
  null;

export const isStored = (upload: Upload): boolean =>
  upload.stored ===
  (upload.small_type === null ? BIT.full : BIT.full | BIT.small);

/**
 * Uses up an address for sending a file, which is good for one try. False when
 * it was used, or the place isn't waiting for a file any more.
 */
export function takeUpload(sql: SqlStorage, id: string, copy: Copy): boolean {
  return (
    sql.exec(
      "UPDATE uploads SET used = used | ?1 WHERE id = ?2 AND used & ?1 = 0",
      BIT[copy],
      id,
    ).rowsWritten > 0
  );
}

/** Notes that a file is in the bucket. False when nothing waits for it any more. */
export function uploadStored(sql: SqlStorage, id: string, copy: Copy): boolean {
  return (
    sql.exec(
      "UPDATE uploads SET stored = stored | ?1 WHERE id = ?2 AND used & ?1 <> 0",
      BIT[copy],
      id,
    ).rowsWritten > 0
  );
}

/**
 * Gives up places nobody sent anything from, with whatever was put there. One
 * that's gone already changes nothing, so its room is given back once.
 */
export function dropUploads(
  chapter: Chapter,
  uploads: readonly Upload[],
): void {
  const dropped = uploads.filter(
    ({ id }) =>
      chapter.sql.exec("DELETE FROM uploads WHERE id = ?", id).rowsWritten > 0,
  );
  eraseFiles(
    chapter,
    dropped.map((one) => ({
      key: fileKey({ of: "chat", about: one.chat_id, id: one.id }),
      bytes: bytesOf(one),
    })),
  );
}

/** The place a file is tried again in place of, when its upload did fail. */
export function failedUpload(
  sql: SqlStorage,
  { memberId, chatId, id }: { memberId: string; chatId: string; id?: string },
): Upload | null {
  const before = id === undefined ? null : uploadOf(sql, id);
  return before &&
    before.sender_id === memberId &&
    before.chat_id === chatId &&
    !isStored(before)
    ? before
    : null;
}

/**
 * How often one is tried again before it counts as another file: each try writes
 * rows, and the whole service has only so many a day.
 */
const FREE_TRIES = 3;

/** What a place's `again` is, for one that takes a failed one's place. */
export const triesAfter = (failed: Upload | null): number =>
  failed && failed.again < FREE_TRIES ? failed.again + 1 : 0;

/** How many of the files asked for count against the day's limit. */
export function newFilesIn(
  sql: SqlStorage,
  memberId: string,
  { chatId, files }: CommandOf<"attach">,
): number {
  const free = files.flatMap(({ insteadOf: id }) => {
    const failed = failedUpload(sql, { memberId, chatId, id });
    return failed && triesAfter(failed) > 0 ? failed.id : [];
  });
  // A failed one makes room for one file, however many name it.
  return files.length - new Set(free).size;
}

// ---- A chat's own photo ----

type ChatPhoto = FileRow & { place: "here" | "leaving" | "away" };

/** The address of the photo a chat shows, or null when it has none to show. */
export function chatPhotoFor(
  chapter: Pick<Chapter, "sql" | "signFile">,
  chatId: string,
  photoId: string | null,
): { fileId: string; address: string; until: number } | null {
  if (photoId === null) return null;
  const [photo] = chapter.sql.exec<ChatPhoto>(
    `SELECT place, ${FILE_COLUMNS} FROM chat_photos
     WHERE chat_id = ? AND id = ? AND place = 'here'`,
    chatId,
    photoId,
  );
  if (!photo) return null;
  // Its small copy: a chat's photo is never shown bigger.
  const { small, full, until } = addressesOf(
    chapter,
    { of: "chat", about: chatId },
    photo,
  );
  return { fileId: photo.id, address: small ?? full, until };
}

/** How many photos and files a message can hold; what's after them is its link. */
export const LINK_POSITION = LIMITS.files;
