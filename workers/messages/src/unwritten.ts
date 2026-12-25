/** How far someone has read a chat, and what reading it changed in the same row. */
type Move = { n: number; archivedN: number | null };

/**
 * How far people have read, kept in memory a moment before it's written, so a
 * chat read again and again as messages come in is one row and not one for each
 * time. Everything that reads where someone has read to goes by the seat as
 * `overlay` shows it, and whatever else touches those columns `write`s first.
 */
export class Unwritten {
  private readonly moves = new Map<
    string,
    Move & { member: string; chat: string }
  >();

  constructor(private readonly sql: SqlStorage) {}

  /** Whether anything is waiting to be written. */
  get waiting(): boolean {
    return this.moves.size > 0;
  }

  note(member: string, chat: string, move: Move): void {
    this.moves.set(`${member}\0${chat}`, { ...move, member, chat });
  }

  /** What someone's seat in a chat says now, if they've read since it was written. */
  overlay(member: string, chat: string): Move | undefined {
    return this.moves.get(`${member}\0${chat}`);
  }

  /**
   * Writes all of it, or only what one person has read. The waits between
   * pushes start over too, in the same row.
   */
  write(only?: string): void {
    const moves = [...this.moves.values()].filter(
      ({ member }) => only === undefined || member === only,
    );
    // Each leaves memory only once it's written, so one that fails keeps the rest.
    for (const { member, chat, n, archivedN } of moves) {
      this.sql.exec(
        `UPDATE seats SET read_n = ?1, marked_unread = 0, archived_n = ?2,
           push_step = 0
         WHERE member_id = ?3 AND chat_id = ?4
           AND (read_n <> ?1 OR marked_unread <> 0 OR archived_n IS NOT ?2
             OR push_step <> 0)`,
        n,
        archivedN,
        member,
        chat,
      );
      this.moves.delete(`${member}\0${chat}`);
    }
  }
}

const kept = new WeakMap<object, Unwritten>();

/** Makes this database's reads known to everything that's given it. */
export function keepReadsOf(sql: object, unwritten: Unwritten): void {
  kept.set(sql, unwritten);
}

/** The reads of the database a query goes through, which may be a watching copy of it. */
export const unwrittenOf = (sql: object): Unwritten | undefined =>
  kept.get(sql);
