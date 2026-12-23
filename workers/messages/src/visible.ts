/** A time someone could read a chat. It has no end while they're in it. */
export interface Period {
  from: number;
  until: number | null;
}

/** A person's place in a chat, now or in the past. */
export interface Seat {
  memberId: string;
  chatId: string;
  /** Whether they're in it now. Someone who left can still read what they had. */
  here: boolean;
  admin: boolean;
  /** What the chat's own settings let them do, when it has any. */
  allowed: unknown;
  periods: Period[];
}

/** What one person may read in one chat. */
export interface Visible {
  seat: Seat;
  /** Whether they may read something sent then. */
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
  const row = sql
    .exec<{ here: number; admin: number; allowed: string; periods: string }>(
      "SELECT here, admin, allowed, periods FROM seats WHERE member_id = ? AND chat_id = ?",
      memberId,
      chatId,
    )
    .toArray()
    .at(0);
  if (!row) return null;
  const periods = JSON.parse(row.periods) as Period[];
  return {
    seat: {
      memberId,
      chatId,
      here: row.here === 1,
      admin: row.admin === 1,
      allowed: JSON.parse(row.allowed),
      periods,
    },
    at: (sentAt) =>
      periods.some(
        ({ from, until }) =>
          sentAt >= from && (until === null || sentAt < until),
      ),
    where: `(chat_id = ? AND (${
      periods
        .map(({ until }) =>
          until === null
            ? "sent_at >= ?"
            : "(sent_at >= ? AND sent_at < ?)",
        )
        .join(" OR ") || "FALSE"
    }))`,
    values: [
      chatId,
      ...periods.flatMap(({ from, until }) =>
        until === null ? [from] : [from, until],
      ),
    ],
  };
}
