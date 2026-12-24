import { env } from "cloudflare:workers";
import type {
  CommandOf,
  EventOf,
  MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import { isGone, messageFor, tellChanged } from "../changing.ts";
import { appOf } from "../hq.ts";
import {
  dropOldReadings,
  dropPicture,
  dropReadings,
  eraseOldPictures,
  keepLonger,
  keepReading,
  keptCard,
  OLD_READINGS,
  readingOf,
  readingView,
  showPictures,
} from "../link-cards.ts";
import { mayVisit } from "../link-reader.ts";
import {
  Refused,
  type Chapter,
  type From,
  type Later,
  type Part,
} from "../part.ts";
import type { MessageRow } from "../view.ts";

/** How long "Remove preview" can be undone. */
const UNDO_MS = 5 * 60_000;
const ERASE_CARD = "erase-link-card";
const OLD_PICTURES = "old-link-pictures";
const DAY = 24 * 60 * 60_000;

/**
 * Every address that's HQ's or the service's own, as far as is known here:
 * where HQ says it is, where each open tab's page is, and where each reached
 * the service.
 */
function ownAddresses({ sql, connections }: Chapter): string[] {
  const app = appOf(sql);
  return [
    ...new Set([
      ...(app ? [app.url] : []),
      ...connections.all().flatMap((one) => connections.attached(one).own),
    ]),
  ];
}

/** An object for each address, by a name that doesn't tell which it is. */
async function readerFor(address: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(address),
  );
  const name = [...new Uint8Array(hash)].map((byte) =>
    byte.toString(16).padStart(2, "0"),
  );
  return env.LINK_READER.getByName(name.join(""));
}

function readLink(
  chapter: Chapter,
  { memberId }: From<"read-link">,
  { requestId, address }: CommandOf<"read-link">,
): MessagesEvent | Later {
  const answer = (card: EventOf<"link">["card"]): MessagesEvent => ({
    type: "link",
    requestId,
    card,
  });
  const own = ownAddresses(chapter);
  if (!mayVisit(address, own)) return answer(null);
  const known = readingOf(chapter.sql, memberId, address);
  if (known) {
    keepLonger(chapter, memberId, address);
    return answer(readingView(chapter, known));
  }
  return {
    later: async () => {
      const reader = await readerFor(address);
      const page = await reader.read(address, own);
      return (then) => {
        if (!page) return answer(null);
        const kept = keepReading(then, memberId, {
          kind: "link",
          address,
          ...page,
        });
        return answer(readingView(then, kept));
      };
    },
  };
}

/** Takes a link's card off for everyone, or puts it back. Your own, at any age. */
function removeCard(
  chapter: Chapter,
  { memberId, place }: From<"remove-card">,
  { messageId, removed }: CommandOf<"remove-card">,
): void {
  const row = messageFor(chapter.sql, place, messageId);
  if (isGone(row)) throw new Refused("gone");
  if (row.sender_id !== memberId) throw new Refused("not-allowed");
  const card = keptCard(row.card);
  // Erased, once it could no longer come back.
  if (card === null && !removed) throw new Refused("gone");
  if (card?.kind !== "link") throw new Refused("bad-request");
  if ((card.removedAt !== undefined) === removed) return;
  const now = Date.now();
  const { removedAt: _, ...shown } = card;
  if (removed) chapter.later(now + UNDO_MS, ERASE_CARD, messageId);
  const next = JSON.stringify(removed ? { ...shown, removedAt: now } : shown);
  keepCard(chapter, place.chatId, row, next);
  tellChanged(chapter, place.chatId, { ...row, card: next });
}

const keepCard = (
  { sql }: Chapter,
  chatId: string,
  { n }: Pick<MessageRow, "n">,
  card: string | null,
) =>
  void sql.exec(
    "UPDATE messages SET card = ? WHERE chat_id = ? AND n = ?",
    card,
    chatId,
    n,
  );

/** Erases a card that was taken off, unless it came back meanwhile. */
function eraseRemoved(chapter: Chapter, messageId: string): void {
  const [row] = chapter.sql.exec<
    { chat_id: string } & Pick<MessageRow, "n" | "card">
  >("SELECT chat_id, n, card FROM messages WHERE id = ?", messageId);
  const card = keptCard(row?.card ?? null);
  if (card?.kind !== "link" || card.removedAt === undefined) return;
  if (Date.now() < card.removedAt + UNDO_MS) return;
  keepCard(chapter, row!.chat_id, row!, null);
  dropPicture(chapter, row!.chat_id, messageId);
}

/** Links' cards: reading a pasted link's page, and taking its card off. */
export default {
  name: "links",
  steps: {
    // What a page gave to whoever pasted its address, until their message is
    // sent or 10 minutes are over.
    "read-links": `CREATE TABLE read_links (
      member_id TEXT NOT NULL,
      address TEXT NOT NULL,
      read_at INTEGER NOT NULL,
      card TEXT NOT NULL,
      PRIMARY KEY (member_id, address)
    ) WITHOUT ROWID`,
    "first-old-pictures": `INSERT INTO due (at, kind, what)
      VALUES ((unixepoch() / 86400 + 1) * 86400000, '${OLD_PICTURES}', '')`,
  },
  commands: { "read-link": readLink, "remove-card": removeCard },
  due: {
    [OLD_READINGS]: dropOldReadings,
    [ERASE_CARD]: eraseRemoved,
    // Looked for each day and not noted with each message, so one that came back
    // with a restored chat is found too.
    [OLD_PICTURES]: (chapter) => {
      // Noted first, so a run that fails doesn't end the days.
      chapter.later((Math.floor(Date.now() / DAY) + 1) * DAY, OLD_PICTURES, "");
      eraseOldPictures(chapter);
    },
  },
  fill: showPictures,
  erased: {
    // A message's own picture goes with its photos and files.
    member: (chapter, memberId) =>
      dropReadings(chapter, "member_id = ?", [memberId]),
  },
} satisfies Part;
