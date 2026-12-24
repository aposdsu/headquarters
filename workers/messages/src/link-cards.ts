import { websitesIn } from "../../../lib/messages/addresses.ts";
import type { MessageView } from "../../../lib/messages/contract.ts";
import type { FoundPage } from "./link-reader.ts";
import type { Chapter } from "./part.ts";

// The cards of links: what's kept of a page that was read, for whoever pasted
// its address, and what a message keeps of it.

/** A link's card as a message keeps it. */
export type KeptLink = {
  kind: "link";
  address: string;
  /** When it was taken off. It can come back for a while, and shows to nobody. */
  removedAt?: number;
} & FoundPage;

type EventCard = Extract<MessageView["card"], { kind: "event" }>;
export type KeptCard = KeptLink | EventCard;

export const keptCard = (card: string | null): KeptCard | null =>
  card === null ? null : (JSON.parse(card) as KeptCard);

/** A message's card as it's shown. */
export function cardView(card: string | null): MessageView["card"] {
  const kept = keptCard(card);
  if (kept?.kind !== "link") return kept;
  if (kept.removedAt !== undefined) return null;
  const { kind, address, site, title, video } = kept;
  return { kind, address, site, title, video, picture: null };
}

/** How long a page that was read waits for its message. */
const WAITS_MS = 10 * 60_000;
export const OLD_READINGS = "old-link-readings";

/** What a member had read of a page, unless it's too long ago. */
export function readingOf(
  sql: SqlStorage,
  memberId: string,
  address: string,
): KeptLink | null {
  const [row] = sql.exec<{ card: string }>(
    "SELECT card FROM read_links WHERE member_id = ? AND address = ? AND read_at > ?",
    memberId,
    address,
    Date.now() - WAITS_MS,
  );
  return row ? (JSON.parse(row.card) as KeptLink) : null;
}

export function keepReading(
  { sql, later }: Chapter,
  memberId: string,
  card: KeptLink,
): void {
  const now = Date.now();
  sql.exec(
    `INSERT INTO read_links (member_id, address, read_at, card)
     VALUES (?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET read_at = excluded.read_at, card = excluded.card`,
    memberId,
    card.address,
    now,
    JSON.stringify(card),
  );
  // At fixed times, so many readings leave one note.
  later((Math.floor(now / WAITS_MS) + 2) * WAITS_MS, OLD_READINGS, "");
}

/** Lets go of what was read too long ago to be sent. */
export const dropOldReadings = ({ sql }: Chapter): void =>
  void sql.exec(
    "DELETE FROM read_links WHERE read_at <= ?",
    Date.now() - WAITS_MS,
  );

/**
 * The card for a message being saved: its first link's, when its sender had
 * that page read. It's used up, so its picture is in one message only.
 */
export function cardFor(
  { sql }: Chapter,
  memberId: string,
  text: string,
): string | null {
  const [address] = websitesIn(text);
  const card = address === undefined ? null : readingOf(sql, memberId, address);
  if (!card) return null;
  sql.exec(
    "DELETE FROM read_links WHERE member_id = ? AND address = ?",
    memberId,
    card.address,
  );
  return JSON.stringify(card);
}

/** A message's card once its words are these: a link's goes with its address. */
export function cardAfterEdit(
  card: string | null,
  text: string,
): string | null {
  const kept = keptCard(card);
  return kept?.kind === "link" && !websitesIn(text).includes(kept.address)
    ? null
    : card;
}
