import { gt } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { emailSends } from "../db/schema.ts";
import { GoogleRequestFailed } from "../google/client.ts";

// Gmail refusing one email, such as for an address it can't use. Its answer
// doesn't say whether the address or the email HQ built is at fault, so it
// never marks an address as bouncing: only a failure notice does.

/** Reasons for a 400 that are about HQ's account, so every email would get one. */
const ABOUT_THE_ACCOUNT = new Set(["failedPrecondition"]);

/**
 * Whether Gmail refused this one email, and not HQ's sign-in, a permission or
 * a limit. A sign-in refused with a 400 comes without a reason.
 */
export const refusedOneEmail = (error: unknown): boolean =>
  error instanceof GoogleRequestFailed &&
  error.status === 400 &&
  error.reason !== undefined &&
  !ABOUT_THE_ACCOUNT.has(error.reason);

/** This many refused, with nothing going out, means every email is at fault. */
const ALL_AT_FAULT = 3;

const LATELY_MS = 60 * 60 * 1000;

/**
 * Lets a loop that emails people carry on after Gmail refuses one of them.
 * With `lastTry`, it gives up on whoever is refused, so the work can end.
 */
export class Refusals {
  private readonly db: Database;
  private readonly lastTry: boolean;
  private first: unknown;
  private count = 0;
  private sent = false;

  constructor(db: Database, lastTry = false) {
    this.db = db;
    this.lastTry = lastTry;
  }

  /** One went out, so a refusal is about its own email. */
  went(): void {
    this.sent = true;
  }

  /** Throws the error unless the loop can carry on with the next person. */
  async pass(error: unknown): Promise<void> {
    if (!refusedOneEmail(error)) throw error;
    this.first ??= error;
    this.count++;
    if (this.count >= ALL_AT_FAULT && !(await this.gmailTakesOthers())) {
      throw error;
    }
  }

  /**
   * After the loop: fails the work if anyone was refused, so it's tried
   * again. At the last try it ends instead, unless Gmail takes nobody's
   * emails, since the refused ones can still go once that's put right.
   */
  async finish(): Promise<void> {
    if (this.count === 0) return;
    if (this.lastTry && (await this.gmailTakesOthers())) return;
    throw this.first;
  }

  /** Whether Gmail took any email in this loop, or of any kind lately. */
  private async gmailTakesOthers(): Promise<boolean> {
    if (this.sent) return true;
    const [taken] = await this.db
      .select({ id: emailSends.id })
      .from(emailSends)
      .where(gt(emailSends.sentAt, new Date(now().getTime() - LATELY_MS)))
      .limit(1);
    this.sent = taken !== undefined;
    return this.sent;
  }
}
