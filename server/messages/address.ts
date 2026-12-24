/** The service's two copies, by the first part of their addresses. */
const LIVE = "app-messages";
const PREVIEWS = "app-messages-dev";

/**
 * Where the messages service is, or null when `MESSAGES_URL` isn't set, can't
 * be read, or is the copy this site may not use: only the live site has the
 * live one, so a value pasted in the wrong place never brings members' messages
 * to a preview. The content security policy needs it on every page, so a wrong
 * one turns Messages off and nothing else.
 */
export function messagesAddress(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const url = env.MESSAGES_URL ? URL.parse(env.MESSAGES_URL) : null;
  if (url?.protocol !== "https:" && url?.protocol !== "http:") return null;
  const notOurs = env.VERCEL_ENV === "production" ? PREVIEWS : LIVE;
  return url.hostname.split(".")[0] === notOurs ? null : url.origin;
}
