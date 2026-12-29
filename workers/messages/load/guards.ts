/** What has to be typed before a whole day's free allowance is used up. */
export const LIMITS_PHRASE = "stop all messages until midnight UTC";

/** What has to be typed before a day's connection messages are sent. */
export const CONNECTIONS_PHRASE = "send over 100,000 messages today";

const COPY = /^https:\/\/app-messages-load-test\.[a-z0-9-]+\.workers\.dev$/;

/**
 * Why this run mustn't start, or null when it may. It fills whatever it's given
 * with made-up people and chats, so it takes only the throwaway copy's address,
 * whoever holds another one's secret.
 */
export function refusal({
  part,
  address,
  confirm,
}: {
  part: "load" | "limits" | "connections";
  address?: string;
  confirm?: string;
}): string | null {
  if (address !== undefined && !COPY.test(address))
    return "--address takes only the throwaway copy, https://app-messages-load-test.<name>.workers.dev. Anywhere else, this would save made-up people and chats.";
  if (part === "load") return null;
  if (address === undefined)
    return "A copy on this computer has no limits: give an --address.";
  if (part === "connections")
    return confirm === CONNECTIONS_PHRASE
      ? null
      : `This sends over 100,000 messages over connections, which may count against the whole account's free requests today. To do that, add --confirm "${CONNECTIONS_PHRASE}".`;
  if (confirm !== LIMITS_PHRASE)
    return `This uses up the whole account's free allowance, so nobody's messages work until 00:00 UTC. To do that, add --confirm "${LIMITS_PHRASE}".`;
  return null;
}
