import type { z } from "zod";
import type { ChatPerson, period } from "../../../lib/messages/contract.ts";

/** A person's place in a chat, now or in the past. */
export type Seat = Pick<ChatPerson, "inChat" | "isAdmin" | "lets">;

/** What one person may read in one chat. */
export interface Visible {
  memberId: string;
  chatId: string;
  seat: Seat;
  /** Whether they may read something from then. */
  at(sentAt: number): boolean;
  /**
   * The same as a condition on `messages`, with the values it needs. It names
   * the chat too, so a query that uses it can't reach another one.
   */
  where: string;
  values: (string | number)[];
}

/**
 * The one way to any message: every read, and every message passed on, goes
 * through this. Null when the person was never in the chat, which looks the
 * same as a chat that doesn't exist.
 */
export function visible(
  sql: SqlStorage,
  memberId: string,
  chatId: string,
): Visible | null {
  const [row] = sql.exec<{
    here: number;
    admin: number;
    lets: string;
    periods: string;
  }>(
    "SELECT here, admin, lets, periods FROM seats WHERE member_id = ? AND chat_id = ?",
    memberId,
    chatId,
  );
  if (!row) return null;
  const periods = JSON.parse(row.periods) as z.infer<typeof period>[];
  const conditions = periods.map(({ until }) =>
    until === null ? "sent_at >= ?" : "(sent_at >= ? AND sent_at < ?)",
  );
  return {
    memberId,
    chatId,
    seat: {
      inChat: row.here === 1,
      isAdmin: row.admin === 1,
      lets: JSON.parse(row.lets) as Seat["lets"],
    },
    at: (sentAt) =>
      periods.some(
        ({ from, until }) =>
          sentAt >= from && (until === null || sentAt < until),
      ),
    where: `(chat_id = ? AND (${conditions.join(" OR ") || "FALSE"}))`,
    values: [
      chatId,
      ...periods.flatMap(({ from, until }) =>
        until === null ? [from] : [from, until],
      ),
    ],
  };
}
