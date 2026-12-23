/** What has to be typed before a whole day's free allowance is used up. */
export const LIMITS_PHRASE = "stop all messages until midnight UTC";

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
  part: "load" | "limits";
  address?: string;
  confirm?: string;
}): string | null {
  if (address !== undefined && !COPY.test(address))
    return "--address takes only the throwaway copy, https://app-messages-load-test.<name>.workers.dev. Anywhere else, this would save made-up people and chats.";
  if (part === "load") return null;
  if (address === undefined)
    return "A copy on this computer has no limits: give an --address.";
  if (confirm !== LIMITS_PHRASE)
    return `This uses up the whole account's free allowance, so nobody's messages work until 00:00 UTC. To do that, add --confirm "${LIMITS_PHRASE}".`;
  return null;
}
