/**
 * Where the messages service is, or null when `MESSAGES_URL` isn't set or can't
 * be read. The content security policy needs it on every page, so a mistyped
 * one turns Messages off and nothing else.
 */
export function messagesAddress(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const url = env.MESSAGES_URL ? URL.parse(env.MESSAGES_URL) : null;
  return url?.protocol === "https:" || url?.protocol === "http:"
    ? url.origin
    : null;
}
