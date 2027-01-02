import { z } from "zod";
import { EMAIL_PATTERN, MOST_EMAIL_CHARACTERS } from "./email-check.ts";

export { isEmailAddress } from "./email-check.ts";

/** An address as the server's schemas read it: trimmed, valid, and not too long. */
export const emailAddress = z
  .string()
  .trim()
  .pipe(z.email({ pattern: EMAIL_PATTERN }).max(MOST_EMAIL_CHARACTERS));
