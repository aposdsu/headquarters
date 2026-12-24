import { websitesIn } from "../../../lib/messages/addresses.ts";
import type { EventOf, MessageView } from "../../../lib/messages/contract.ts";
import { fileKey } from "../../../lib/messages/files.ts";
import type { FileGrant } from "../../../lib/messages/sign.ts";
import type { FoundPage, KeptPicture } from "./link-reader.ts";
import type { Chapter, Once } from "./part.ts";
import {
  addressesOf,
  countSpace,
  eraseFiles,
  FILE_COLUMNS,
  LINK_POSITION,
  spaceLeft,
  type FileRow,
} from "./storage.ts";
import type { MessageRow } from "./view.ts";
import type { Visible } from "./visible.ts";

// The cards of links: what's kept of a page that was read, for whoever pasted
// its address, and what a message keeps of it. A message's picture is with its
// photos and files, as one of kind "link".

type LinkCard = NonNullable<EventOf<"link">["card"]>;

/** A link's card as a message keeps it. */
export type KeptLink = {
  kind: "link";
  address: string;
  /** When it was taken off. It can come back for a while, and shows to nobody. */
  removedAt?: number;
} & FoundPage;

/** A page that was read, waiting for its message. */
type Reading = KeptLink & { picture: KeptPicture | null };

type EventCard = Extract<MessageView["card"], { kind: "event" }>;
export type KeptCard = KeptLink | EventCard;

export const keptCard = (card: string | null): KeptCard | null =>
  card === null ? null : (JSON.parse(card) as KeptCard);

/** A message's card as it's shown. A link's picture is put in by `showPictures`. */
export function cardView(card: string | null): MessageView["card"] {
  const kept = keptCard(card);
  if (kept?.kind !== "link") return kept;
  if (kept.removedAt !== undefined) return null;
  const { kind, address, site, title, video } = kept;
  return { kind, address, site, title, video, picture: null };
}

// ---- Pictures ----

type PictureFile = Pick<FileRow, "id" | "size" | "width" | "height"> &
  Pick<FileGrant, "type">;

const nameOf = ({ type }: Pick<FileGrant, "type">) =>
  type.replace("image/", "picture.");

/** A picture as it's shown, at an address of the service's own. */
function pictureView(chapter: Chapter, file: PictureFile): LinkCard["picture"] {
  const { id, type, size, width, height } = file;
  if (width === null || height === null) return null;
  const { full, until } = addressesOf(
    chapter,
    { of: "link" },
    { id, type, size, name: nameOf(file), small_type: null, small_size: null },
  );
  return { width, height, address: full, until };
}

/** Has pictures erased. Whatever recorded them is gone already. */
const erasePictures = (
  chapter: Chapter,
  pictures: readonly Pick<FileRow, "id" | "size">[],
): void =>
  eraseFiles(
    chapter,
    pictures.map(({ id, size }) => ({
      key: fileKey({ of: "link", id }),
      bytes: size,
    })),
  );

/** Puts their pictures in the cards of these messages of a chat. */
export function showPictures(
  chapter: Chapter,
  { chatId }: Visible,
  messages: readonly MessageView[],
  once: Once,
): void {
  const ids = messages
    .filter(({ card }) => card?.kind === "link")
    .map((message) => message.id);
  if (ids.length === 0) return;
  // The addresses are the same for everyone, so they're made once.
  const pictures = once(`link pictures ${ids.join()}`, () =>
    chapter.sql
      .exec<{ message_id: string } & FileRow>(
        `SELECT message_id, ${FILE_COLUMNS} FROM files
         WHERE chat_id = ? AND message_id IN (${ids.map(() => "?").join()})
           AND position = ${LINK_POSITION} AND place = 'here'`,
        chatId,
        ...ids,
      )
      .toArray()
      .map((file) => ({
        messageId: file.message_id,
        view: pictureView(chapter, file),
      })),
  );
  for (const { id, card } of messages)
    if (card?.kind === "link")
      card.picture = pictures.find((one) => one.messageId === id)?.view ?? null;
}

/** Forgets the picture of a message's link and has it erased. */
export function dropPicture(
  chapter: Chapter,
  chatId: string,
  messageId: string,
): void {
  const pictures = chapter.sql
    .exec<Pick<FileRow, "id" | "size">>(
      `DELETE FROM files WHERE chat_id = ? AND message_id = ?
         AND position = ${LINK_POSITION} RETURNING id, size`,
      chatId,
      messageId,
    )
    .toArray();
  erasePictures(chapter, pictures);
}

/** How long a picture is kept. Its card stays, without it. */
const PICTURE_MS = 90 * 24 * 60 * 60_000;

/** Erases every picture that's been in its message that long. */
export function eraseOldPictures(chapter: Chapter): void {
  const old = chapter.sql
    .exec<{ chat_id: string; message_id: string }>(
      // From the few pictures there are, and not from every old message.
      `SELECT files.chat_id, message_id
       FROM files INDEXED BY files_links
       CROSS JOIN messages ON messages.id = message_id
       WHERE files.kind = 'link' AND sent_at <= ?`,
      Date.now() - PICTURE_MS,
    )
    .toArray();
  for (const { chat_id, message_id } of old)
    dropPicture(chapter, chat_id, message_id);
}

// ---- Pages that were read ----

/** How long a page that was read waits for its message. */
const WAITS_MS = 10 * 60_000;
export const OLD_READINGS = "old-link-readings";

const readingIn = (row: { card: string }) => JSON.parse(row.card) as Reading;

/** What a member had read of a page, unless it's too long ago. */
export function readingOf(
  sql: SqlStorage,
  memberId: string,
  address: string,
): Reading | null {
  const [row] = sql.exec<{ card: string }>(
    "SELECT card FROM read_links WHERE member_id = ? AND address = ? AND read_at > ?",
    memberId,
    address,
    Date.now() - WAITS_MS,
  );
  return row ? readingIn(row) : null;
}

/** Starts the wait over, for a member who asked for the page again. */
export function keepLonger(
  { sql, later }: Chapter,
  memberId: string,
  address: string,
): void {
  const now = Date.now();
  sql.exec(
    "UPDATE read_links SET read_at = ? WHERE member_id = ? AND address = ?",
    now,
    memberId,
    address,
  );
  dropLater(later, now);
}

/** At fixed times, so many readings leave one note. */
const dropLater = (later: Chapter["later"], now: number) =>
  later((Math.floor(now / WAITS_MS) + 2) * WAITS_MS, OLD_READINGS, "");

/** A page that was read, as its card is shown to whoever pasted its address. */
export function readingView(chapter: Chapter, reading: Reading): LinkCard {
  const { kind, address, site, title, video, picture } = reading;
  return {
    kind,
    address,
    site,
    title,
    video,
    picture: picture && pictureView(chapter, picture),
  };
}

/** Keeps what was read for its member, and gives back what was kept. */
export function keepReading(
  chapter: Chapter,
  memberId: string,
  found: Reading,
): Reading {
  const { sql, later } = chapter;
  const now = Date.now();
  // The one before it, read at the same moment in another tab or long ago.
  dropReadings(chapter, "member_id = ? AND address = ?", [
    memberId,
    found.address,
  ]);
  // Every photo and file counts towards the room there is, and this isn't
  // worth being the one that fills it.
  const picture =
    found.picture && found.picture.size <= spaceLeft(sql)
      ? found.picture
      : null;
  countSpace(sql, found.picture?.size ?? 0);
  if (found.picture && !picture) erasePictures(chapter, [found.picture]);
  const reading = { ...found, picture };
  sql.exec(
    "INSERT INTO read_links (member_id, address, read_at, card) VALUES (?, ?, ?, ?)",
    memberId,
    reading.address,
    now,
    JSON.stringify(reading),
  );
  dropLater(later, now);
  return reading;
}

/** Forgets some of what was read and never sent, with its pictures. */
export function dropReadings(
  chapter: Chapter,
  which: string,
  values: readonly (string | number)[],
): void {
  const pictures = chapter.sql
    .exec<{ card: string }>(
      `DELETE FROM read_links WHERE ${which} RETURNING card`,
      ...values,
    )
    .toArray()
    .flatMap((row) => readingIn(row).picture ?? []);
  erasePictures(chapter, pictures);
}

/** Lets go of what was read too long ago to be sent. */
export const dropOldReadings = (chapter: Chapter): void =>
  dropReadings(chapter, "read_at <= ?", [Date.now() - WAITS_MS]);

// ---- A message's card ----

/**
 * The card for a message being saved: its first link's, when its sender had
 * that page read. The message takes it over, so its picture is in one only.
 */
export function cardFor(
  { sql }: Chapter,
  { memberId, chatId }: Pick<Visible, "memberId" | "chatId">,
  messageId: string,
  text: string,
): string | null {
  const [address] = websitesIn(text);
  const reading =
    address === undefined ? null : readingOf(sql, memberId, address);
  if (!reading) return null;
  sql.exec(
    "DELETE FROM read_links WHERE member_id = ? AND address = ?",
    memberId,
    reading.address,
  );
  const { picture, ...card } = reading;
  if (picture)
    sql.exec(
      `INSERT INTO files (chat_id, message_id, position, place, ${FILE_COLUMNS})
       VALUES (?, ?, ${LINK_POSITION}, 'here', ?, 'link', ?, ?, ?, ?, ?, NULL, NULL)`,
      chatId,
      messageId,
      picture.id,
      nameOf(picture),
      picture.type,
      picture.size,
      picture.width,
      picture.height,
    );
  return JSON.stringify(card satisfies KeptLink);
}

/** A message's card once its words are these: a link's goes with its address. */
export function cardAfterEdit(
  chapter: Chapter,
  chatId: string,
  { id, card }: Pick<MessageRow, "id" | "card">,
  text: string,
): string | null {
  const kept = keptCard(card);
  if (kept?.kind !== "link" || websitesIn(text).includes(kept.address))
    return card;
  dropPicture(chapter, chatId, id);
  return null;
}
