import type { CallAnswer, CallBody } from "../../lib/messages/contract.ts";
import { pushServiceOf } from "../../lib/messages/measure.ts";
import { now } from "../clock.ts";
import { createErrorClient, type ErrorClient } from "../errors.ts";
import {
  DAY_S,
  refusalOf,
  sendWebPush,
  type SendPush,
} from "../notifications/push.ts";

// The pushes for new messages. The messages service says who gets one and what
// it says, so this opens no database connection, however busy a chat is.

/** Devices sent to at the same time. */
const AT_ONCE = 100;
/** The service waits 30 seconds for the answer. */
const LONGEST_MS = 20_000;

/**
 * Sends them all, and answers with the devices that no longer take any, and
 * those there was no time for, which the service tries again.
 */
export async function sendMessagePushes(
  { pushes }: CallBody<"push">,
  send: SendPush = sendWebPush,
  errors: ErrorClient = createErrorClient(process.env),
): Promise<CallAnswer<"push">> {
  const all = pushes.flatMap(({ devices, title, body, chatId }) => {
    const message = JSON.stringify({
      title,
      body,
      url: `/messages/${chatId}`,
      tag: chatId,
      renotify: true,
    });
    // A phone that was off gets only the newest from each chat.
    const topic = chatId.replaceAll("-", "");
    return devices.map((device) => ({ device, message, topic }));
  });
  const until = now().getTime() + LONGEST_MS;
  const gone: string[] = [];
  const untried: string[] = [];
  const failed = new Map<string, number>();
  const each = all.values();
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (const { device, message, topic } of each) {
        const { endpoint, p256dh, auth } = device;
        if (now().getTime() > until) {
          untried.push(endpoint);
          continue;
        }
        try {
          await send({ endpoint, keys: { p256dh, auth } }, message, {
            urgency: "high",
            ttl: DAY_S,
            topic,
          });
        } catch (error) {
          const refusal = refusalOf(error);
          if (refusal === "gone") {
            gone.push(endpoint);
            continue;
          }
          // Not tried again: the message still shows as unread.
          const why = `${pushServiceOf(endpoint)} ${refusal?.status ?? "failed"}`;
          failed.set(why, (failed.get(why) ?? 0) + 1);
        }
      }
    }),
  );
  if (failed.size > 0) {
    errors.captureException(new Error("Pushes for messages failed."), {
      properties: {
        failed: [...failed].map(([why, n]) => `${why}: ${n}`).join(", "),
      },
    });
  }
  if (untried.length > 0) {
    errors.captureException(new Error("Pushes for messages took too long."), {
      properties: { untried: `${untried.length} of ${all.length}` },
    });
  }
  return { gone, ...(untried.length > 0 && { untried }) };
}
