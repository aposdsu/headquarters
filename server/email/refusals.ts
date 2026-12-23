import { and, eq, gt, isNotNull, type SQL } from "drizzle-orm";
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

const MINUTE_MS = 60 * 1000;

/** The emails a loop sends: their kind, and the job they're recorded under. */
type Job = { kind: string; jobKey: string; lastTry?: boolean };

/**
 * Lets a loop that emails people carry on after Gmail refuses one of them.
 * With `lastTry`, it gives up on whoever is refused, so the work can end.
 * What went out is read from the records of email, never told by the loop: a
 * send that skipped someone already emailed looks the same as one that worked.
 */
export class Refusals {
  private readonly db: Database;
  private readonly job: Job;
  private first: unknown;
  private count = 0;

  constructor(db: Database, job: Job) {
    this.db = db;
    this.job = job;
  }

  /** Throws the error unless the loop can carry on with the next person. */
  async pass(error: unknown): Promise<void> {
    if (!refusedOneEmail(error)) throw error;
    this.first ??= error;
    this.count++;
    if (this.count >= ALL_AT_FAULT && !(await this.othersWentOut(10))) {
      throw error;
    }
  }

  /**
   * After the loop: fails the work if anyone was refused, so it's tried
   * again. At the last try it ends instead for one or two people, when the
   * job reached others or emails like it are going out this minute. Never for
   * more: that can be a fault that began after some had gone out, and they can
   * all still go once it's put right.
   */
  async finish(): Promise<void> {
    if (this.count === 0) return;
    if (
      this.job.lastTry &&
      this.count < ALL_AT_FAULT &&
      ((await this.reachedSomeone()) || (await this.othersWentOut(1)))
    ) {
      return;
    }
    throw this.first;
  }

  /**
   * Whether Gmail took an email of the same kind in the last few minutes.
   * Another kind says nothing: HQ builds each in its own way.
   */
  private othersWentOut(minutes: number): Promise<boolean> {
    return this.taken(
      and(
        eq(emailSends.kind, this.job.kind),
        gt(emailSends.sentAt, new Date(now().getTime() - minutes * MINUTE_MS)),
      ),
    );
  }

  private reachedSomeone(): Promise<boolean> {
    return this.taken(
      and(eq(emailSends.jobKey, this.job.jobKey), isNotNull(emailSends.sentAt)),
    );
  }

  private async taken(which: SQL | undefined): Promise<boolean> {
    const [found] = await this.db
      .select({ id: emailSends.id })
      .from(emailSends)
      .where(which)
      .limit(1);
    return found !== undefined;
  }
}
