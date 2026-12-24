import { isErased } from "./erased.ts";
import type { Kept, Look } from "./visible.ts";

/** A chat that's closed while it's put back as it was. */
export type Restore = {
  run: string;
  /** The time of the copy, or null when none was used yet. */
  restored_to: number | null;
  /** The highest number of a message in the copy it comes from. */
  newest: number;
  /**
   * Which state from HQ opens the chat: the one sent for this run, or the next
   * newer one. Null until everything is back, and nothing opens it before.
   */
  opens_with: "asked" | "newer" | null;
};

export const restoreOf = (sql: SqlStorage, chatId: string): Restore | null =>
  sql
    .exec<Restore>(
      "SELECT run, restored_to, newest, opens_with FROM restores WHERE chat_id = ?",
      chatId,
    )
    .toArray()
    .at(0) ?? null;

/** Whether nobody may read or write there for now. */
export const isClosed = (sql: SqlStorage, chatId: string): boolean =>
  restoreOf(sql, chatId) !== null;

/**
 * What's remembered of the copy until the chat opens, for whoever went since.
 * It has no names, so an account that's erased meanwhile leaves none here.
 */
export type Copied = {
  /** How the chat looked in the copy. */
  look: Look | null;
  /** The ids of the first few people in it then. */
  people: string[];
  /** The ids of everyone whose lost place came from the copy, in any run. */
  back: string[];
};

export function copiedOf(sql: SqlStorage, chatId: string): Copied {
  const [row] = sql.exec<{ copied: string | null }>(
    "SELECT copied FROM restores WHERE chat_id = ?",
    chatId,
  );
  return row?.copied
    ? (JSON.parse(row.copied) as Copied)
    : { look: null, people: [], back: [] };
}

/**
 * How the chat looked to someone whose place came back from the copy, or null.
 * They went after the copy, and nothing here says when: how it looks now can be
 * from after they went.
 */
export function lookInCopy(
  sql: SqlStorage,
  { look, people }: Copied,
  memberId: string,
): string | null {
  if (!look) return null;
  const first = sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM members WHERE id IN (SELECT value FROM json_each(?))",
      JSON.stringify(people.filter((id) => id !== memberId)),
    )
    .toArray()
    .filter(({ id }) => !isErased(sql, id))
    .slice(0, 4)
    .map(({ id, name }) => ({
      memberId: id,
      name,
      isAdmin: false,
      gone: null,
    }));
  return JSON.stringify({ ...look, first } satisfies Kept);
}
