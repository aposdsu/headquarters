import type {
  ChatState,
  MessageView,
  PersonView,
} from "../../../lib/messages/contract.ts";
import { mentionsKept, wordsOf } from "../../../lib/messages/mentions.ts";
import type { Visible } from "./visible.ts";

// Who a message mentions, kept with it. Everything else about mentions is
// worked out from that when it's needed.

type Mention = MessageView["mentions"][number];
/** As it's kept. A quiet one was added by an edit, and tells nobody. */
type Kept = Mention & { quiet?: true };

const keptIn = (mentions: string | null): Kept[] =>
  mentions === null ? [] : (JSON.parse(mentions) as Kept[]);

/** A message's mentions as people see them. */
export const mentionsOf = (mentions: string | null): Mention[] =>
  keptIn(mentions).map(({ memberId, start, length }) => ({
    memberId,
    start,
    length,
  }));

/** Who a message tells that it mentions them. */
export const toldBy = (mentions: string | null): ReadonlySet<string> =>
  new Set(
    keptIn(mentions)
      .filter((one) => !one.quiet)
      .map((one) => one.memberId),
  );

/**
 * What to keep of the mentions a message was sent or edited with: those whose
 * words are that person's name, so nobody is told of a name that isn't theirs.
 * A one-to-one has none: they'd get past a mute that nobody there can close to
 * them.
 */
export function mentionsToKeep(
  {
    kind,
    here,
  }: {
    kind: ChatState["kind"];
    here: () => readonly Pick<PersonView, "memberId" | "name">[];
  },
  text: string,
  asked: readonly Mention[] | undefined,
  /** What the message had until this edit. */
  before?: { text: string | null; mentions: string | null },
): string | null {
  if (!asked?.length || kind === "direct") return null;
  const told = before && toldBy(before.mentions);
  const names = new Map(here().map((one) => [one.memberId, one.name]));
  // Someone who left or was renamed since stays mentioned, in the same words.
  const had = keptIn(before?.mentions ?? null).map((one) => ({
    memberId: one.memberId,
    words: wordsOf(before?.text ?? "", one),
  }));
  const fits = (memberId: string, words: string) =>
    names.get(memberId) === words ||
    had.some((one) => one.memberId === memberId && one.words === words);
  const kept = mentionsKept(text, asked, fits).map(
    ({ memberId, start, length }): Kept => ({
      memberId,
      start,
      length,
      ...(told && !told.has(memberId) && { quiet: true }),
    }),
  );
  return kept.length > 0 ? JSON.stringify(kept) : null;
}

/** How many of a chat's unread messages with mentions are looked through. */
const MOST = 100;

/**
 * The first unread message that told someone it mentions them. It has an index
 * of only the messages with mentions, so it reads about two rows for each of
 * those that's unread, and none of the rest.
 */
export function mentionedIn(
  sql: SqlStorage,
  { memberId, readTo, blocked, where, values }: Visible,
): { by: string; messageId: string } | null {
  // The newest ones, so a new mention is found however many were never read.
  const rows = sql
    .exec<{ id: string; sender_id: string; mentions: string }>(
      `SELECT id, sender_id, mentions FROM messages INDEXED BY messages_mentioning
       WHERE ${where} AND mentions IS NOT NULL AND sender_id <> ?
         AND deleted_at IS NULL AND removed_at IS NULL
       ORDER BY n DESC LIMIT ?`,
      ...values({ after: readTo }),
      memberId,
      MOST,
    )
    .toArray();
  const first = rows.findLast(
    (row) => !blocked.has(row.sender_id) && toldBy(row.mentions).has(memberId),
  );
  return first ? { by: first.sender_id, messageId: first.id } : null;
}
