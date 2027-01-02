import { z } from "zod";

// What counts as an email address, for the browser's checks and the server's
// schemas alike, so a form never accepts what the server then refuses.

const MOST_CHARACTERS = 254;

/** An address as the server's schemas read it: trimmed, valid, and not too long. */
export const emailAddress = z
  .string()
  .trim()
  .pipe(z.email().max(MOST_CHARACTERS));

/** Whether the text is one email address the server will accept. */
export function isEmailAddress(text: string): boolean {
  return emailAddress.safeParse(text).success;
}
