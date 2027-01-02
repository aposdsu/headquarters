// What counts as an email address, without zod, so the browser's checks on the
// sign-in form don't load it. The server's schema (email-address.ts) is built
// from the same pattern, so a form never accepts what the server then refuses.

const MOST_CHARACTERS = 254;

/** The pattern zod's `z.email()` uses. */
export const EMAIL_PATTERN =
  /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;

/** Whether the text is one email address the server will accept. */
export function isEmailAddress(text: string): boolean {
  const address = text.trim();
  return address.length <= MOST_CHARACTERS && EMAIL_PATTERN.test(address);
}

export { MOST_CHARACTERS as MOST_EMAIL_CHARACTERS };
