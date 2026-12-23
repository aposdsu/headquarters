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

/** This many refused before any went out means the fault is in every email. */
const ALL_AT_FAULT = 3;

/** Lets a loop that emails people carry on after Gmail refuses one of them. */
export class Refusals {
  private first: unknown;
  private count = 0;
  private sent = false;

  /** One went out, so a refusal is about its own email. */
  went(): void {
    this.sent = true;
  }

  /** Throws the error unless the loop can carry on with the next person. */
  pass(error: unknown): void {
    if (!refusedOneEmail(error)) throw error;
    this.first ??= error;
    this.count++;
    if (!this.sent && this.count === ALL_AT_FAULT) throw error;
  }

  /** After the loop: fails the work if anyone was refused, so it's retried. */
  finish(): void {
    if (this.count > 0) throw this.first;
  }
}
