import { isDailyLimit } from "./daily-limit.ts";
import { logFailure } from "./log.ts";

/** What to do when something noted for later comes up. It can run twice. */
export type WhenDue = (what: string) => void | Promise<void>;

const AT_ONCE = 100;
const MINUTE = 60_000;
const LONGEST_WAIT = 6 * 60 * MINUTE;

/**
 * What's to be done later. An object has one alarm, so a table holds everything
 * and the alarm is always set for the first of it.
 */
export class Due {
  /** The last of each kind that's being done. */
  private readonly doing = new Map<string, Promise<void>>();

  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly handlers: ReadonlyMap<string, WhenDue>,
  ) {}

  /** Notes something for later. Noting the same thing for the same time twice does nothing. */
  add(at: number, kind: string, what: string): void {
    const first = this.first();
    this.storage.sql.exec(
      "INSERT INTO due (at, kind, what) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
      at,
      kind,
      what,
    );
    // Setting the alarm is a row written, so only when this comes before the rest.
    if (first === null || at < first) this.setAlarm(at);
  }

  /**
   * Does everything that has come up, or all of one kind, then sets the alarm
   * for what's next.
   */
  async run(kind: string | null = null): Promise<void> {
    const now = Date.now();
    const rows = this.storage.sql
      .exec<{ at: number; kind: string; what: string; tries: number }>(
        `SELECT at, kind, what, tries FROM due
         WHERE at <= ?1 AND (?2 IS NULL OR kind = ?2) ORDER BY at LIMIT ?3`,
        now,
        kind,
        AT_ONCE,
      )
      .toArray();
    for (const row of rows) {
      let retryAt: number | null = null;
      try {
        await this.do(row.kind, row.what);
      } catch (error) {
        // Nothing works until tomorrow, so all of it stays as it is.
        if (isDailyLimit(error)) throw error;
        // Kept, with a growing wait: newer code may have noted it, and one that
        // always fails mustn't hold up the rest or use up the day's writes.
        logFailure(
          this.handlers.has(row.kind) ? `due ${row.kind}` : "due",
          error,
        );
        retryAt = now + Math.min(MINUTE * 2 ** row.tries, LONGEST_WAIT);
      }
      this.storage.transactionSync(() => {
        this.storage.sql.exec(
          "DELETE FROM due WHERE at = ? AND kind = ? AND what = ?",
          row.at,
          row.kind,
          row.what,
        );
        if (retryAt !== null)
          this.storage.sql.exec(
            `INSERT INTO due (at, kind, what, tries) VALUES (?, ?, ?, ?)
             ON CONFLICT DO UPDATE SET tries = excluded.tries`,
            retryAt,
            row.kind,
            row.what,
            row.tries + 1,
          );
      });
    }
    this.setAlarmForFirst();
  }

  /** One of a kind at a time: the alarm can go off while one is being done. */
  private async do(kind: string, what: string): Promise<void> {
    const handler = this.handlers.get(kind);
    if (!handler) throw new Error("Nothing handles this kind");
    const before = this.doing.get(kind);
    const mine = (async () => {
      if (before) await before.catch(() => {});
      await handler(what);
    })();
    this.doing.set(kind, mine);
    try {
      await mine;
    } finally {
      if (this.doing.get(kind) === mine) this.doing.delete(kind);
    }
  }

  /**
   * Sets the alarm again if something is due and there's none. Cloudflare gives
   * up on an alarm after a few failures, and everything due would wait forever.
   */
  async recover(): Promise<void> {
    if ((await this.storage.getAlarm()) === null) this.setAlarmForFirst();
  }

  private setAlarmForFirst(): void {
    const first = this.first();
    if (first !== null) this.setAlarm(first);
  }

  private first(): number | null {
    return this.storage.sql
      .exec<{ at: number | null }>("SELECT MIN(at) AS at FROM due")
      .one().at;
  }

  private setAlarm(at: number): void {
    // Not waited for: what the object sends is held back until it's saved.
    void this.storage.setAlarm(at);
  }
}
