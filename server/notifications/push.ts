import { and, eq } from "drizzle-orm";
import {
  generateRequestDetails,
  type RequestOptions,
  sendNotification as sendWebPushMessage,
} from "web-push";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { notifications, pushSubscriptions } from "../db/schema.ts";
import { createErrorClient, type ErrorClient } from "../errors.ts";
import { isOn } from "../features/check.ts";
import {
  DUE_EARLY_MS,
  LeftUntil,
  transactionThenDeliver,
  type Handler,
} from "../jobs/outbox.ts";
import { getQStash } from "../jobs/qstash.ts";
import { scheduleJob } from "../jobs/schedule.ts";
import { slotFor } from "../jobs/slots.ts";
import { membersChanged } from "../messages/access.ts";
import { mocksAreOn } from "../mocks/on.ts";
import { outsideFetch } from "../mocks/outside.ts";
import { loadAccess } from "../permissions/check.ts";
import { believedWait, retryAfterTime } from "../retry-after.ts";
import { offerStands } from "../waitlist.ts";
import { wordsNow } from "./late.ts";
import {
  NO_DEVICE_STEP,
  plainText,
  pushStep,
  refusedStep,
  type TextPart,
} from "./model.ts";
import { wants } from "./preferences.ts";
import {
  currentPushKey,
  isAboutKey,
  noteRefusal,
  usable,
} from "./push-refusals.ts";
import { pushAuthorization } from "./push-token.ts";

// The push for a notification, queued by sendNotification as a "push" outbox
// row, sent to every device the member turned push on for.

const Payload = z.object({
  notificationId: z.uuid(),
  trueUntil: z.iso.datetime().optional(),
  push: z
    .object({ text: z.string().min(1), until: z.iso.datetime() })
    .optional(),
});

// A phone that's off for longer than a day finds it in HQ instead.
export const DAY_S = 24 * 60 * 60;

// Old news isn't worth a buzz. Long enough for a push to wait for waking
// hours and then be retried for a day.
const STALE_MS = 2 * 24 * 60 * 60 * 1000;

// Push services refuse a message over 4 KB, and phones show far less.
const BODY_MAX = 500;

export type SendPush = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  /**
   * `ttl`: how many seconds the push service may keep it for a phone that's
   * off. A newer one with the same `topic` replaces one it still keeps.
   */
  options: { urgency: "high" | "normal"; ttl: number; topic?: string },
) => Promise<unknown>;

const LONGEST_WAIT_MS = 10_000;

/**
 * What web-push does with a message, for where mocks are on: it sends with
 * Node's own https, which they can't answer. Fails with the same fields.
 */
async function sendToMock(
  subscription: Parameters<SendPush>[0],
  payload: string,
  options: RequestOptions,
): Promise<void> {
  const { endpoint, method, headers, body } = generateRequestDetails(
    subscription,
    payload,
    options,
  );
  const answer = await outsideFetch(endpoint, {
    method,
    headers: Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name, String(value)]),
    ),
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(LONGEST_WAIT_MS),
  });
  if (answer.ok) return;
  throw Object.assign(new Error("Received unexpected response code"), {
    statusCode: answer.status,
    body: await answer.text(),
    headers: Object.fromEntries(answer.headers),
  });
}

export const sendWebPush: SendPush = async (
  subscription,
  payload,
  { urgency, ttl, topic },
) => {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const contact = process.env.CHAPTER_CONTACT_EMAIL;
  if (!publicKey || !privateKey || !contact) {
    throw new Error(
      "Push needs VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and CHAPTER_CONTACT_EMAIL. Make the two keys with `pnpm exec web-push generate-vapid-keys`.",
    );
  }
  const send = mocksAreOn() ? sendToMock : sendWebPushMessage;
  await send(subscription, payload, {
    headers: {
      Authorization: pushAuthorization(new URL(subscription.endpoint).origin, {
        publicKey,
        privateKey,
        contact: `mailto:${contact}`,
      }),
    },
    urgency,
    TTL: ttl,
    topic,
    timeout: LONGEST_WAIT_MS,
  });
};

/** The handler for "push" rows; tests pass their own `send`. */
export function createPushHandler(
  send: SendPush = sendWebPush,
  errors: ErrorClient = createErrorClient(process.env),
): Handler {
  return async ({ payload, step, db }) => {
    const { notificationId, trueUntil, push } = Payload.parse(payload);
    const [row] = await db
      .select()
      .from(notifications)
      .where(eq(notifications.id, notificationId));
    // Deleted or answered in HQ since.
    if (!row || row.actionDone) return;
    const made = row.parts as TextPart[];
    const words = await wordsNow(
      db,
      row.kind,
      {
        key: row.key,
        memberId: row.memberId,
        href: row.href,
        text: made,
      },
      {
        text: made,
        subject: "",
        trueUntil: trueUntil ? new Date(trueUntil) : undefined,
        push: push && { text: push.text, until: new Date(push.until) },
      },
    );
    if (!words) return;
    if (now().getTime() - row.createdAt.getTime() > STALE_MS) return;
    // Passed on or cancelled while it waited for the morning.
    if (
      row.kind === "spot-opened" &&
      !(await offerStands(db, row.href, row.memberId))
    ) {
      return;
    }
    // Turned off while it waited for the morning.
    if (
      row.kind === "term-started-unreviewed" &&
      !(await isOn(db, "start-a-term", null))
    ) {
      return;
    }
    const urgent = row.bannerTone === "urgent";
    if (!urgent && !(await wants(db, row.memberId, row.kind, "push"))) return;
    if (!(await pushIsOn(db, row.memberId))) return;

    const devices = await db
      .select()
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.memberId, row.memberId),
          usable(currentPushKey()),
        ),
      );
    if (devices.length === 0) {
      await step(NO_DEVICE_STEP, async () => {});
      return;
    }
    const text = words.push?.text ?? plainText(words.text);
    // Kept for a phone that's off as long as its words are true: until then
    // for words made to last, or a day at most for any others. Never zero,
    // which Apple refuses.
    const secondsTo = (at: Date) =>
      Math.max(1, Math.ceil((at.getTime() - now().getTime()) / 1000));
    const ttl = words.push
      ? secondsTo(words.push.until)
      : words.trueUntil
        ? Math.min(DAY_S, secondsTo(words.trueUntil))
        : DAY_S;
    const message = JSON.stringify({
      title: appName(await getChapterSettings(db)),
      body: text.length > BODY_MAX ? `${text.slice(0, BODY_MAX - 1)}…` : text,
      url: `/notifications/open/${notificationId}`,
      tag: notificationId,
    });

    const failures: unknown[] = [];
    for (const it of devices) {
      const { id, endpoint, p256dh, auth } = it;
      const device = eq(pushSubscriptions.id, id);
      try {
        await step(pushStep(id), async () => {
          try {
            await send({ endpoint, keys: { p256dh, auth } }, message, {
              urgency: urgent ? "high" : "normal",
              ttl,
              topic: topicOf(row),
            });
          } catch (error) {
            const refusal = refusalOf(error);
            if (refusal === null) throw asksToWait(error) ?? error;
            await step(refusedStep(id), async () => {});
            if (refusal === "gone") {
              await db.delete(pushSubscriptions).where(device);
              await transactionThenDeliver(db, (tx) =>
                membersChanged(tx, [row.memberId]),
              );
              return;
            }
            // Sending it again can't help, so it isn't tried again.
            const { status } = refusal;
            const { report } = await noteRefusal(db, it, status);
            if (!report) return;
            errors.captureException(
              new Error(
                isAboutKey(status)
                  ? "A push service refuses the app's push key."
                  : "A push service refused a push.",
              ),
              {
                properties: {
                  service: new URL(endpoint).hostname,
                  status: String(status),
                  ...(refusal.reason && { reason: refusal.reason }),
                },
              },
            );
            return;
          }
          await db
            .update(pushSubscriptions)
            .set({
              lastUsedAt: now(),
              refusedAt: null,
              refusedStatus: null,
              publicKey: currentPushKey() ?? it.publicKey,
            })
            .where(device);
        });
      } catch (error) {
        // The member's other devices still get theirs; the retry skips them.
        failures.push(error);
      }
    }
    if (failures.length === 0) return;
    // Nothing is tried again before the last of the times they asked for.
    const [wait] = failures
      .filter((f) => f instanceof LeftUntil)
      .toSorted((a, b) => b.until.getTime() - a.until.getTime());
    if (wait) await wakeAfter(db, wait.until);
    throw wait ?? failures[0];
  };
}

/** What happens to an event, where only the latest is worth hearing. */
const ONE_PER_EVENT: readonly string[] = [
  "event-reminder",
  "event-moved",
  "event-cancelled",
  "event-deleted",
];

/**
 * One topic for each event, so a phone that was off doesn't get a reminder
 * with the old time beside the news that it moved. Their keys all name the
 * event second. A topic has 32 characters at most, which is an id without its
 * dashes.
 */
function topicOf({ kind, key }: { kind: string; key: string }) {
  return ONE_PER_EVENT.includes(kind)
    ? key.split(":")[1]?.replaceAll("-", "")
    : undefined;
}

/** A tap opens the notification through its own link, so both switches count. */
async function pushIsOn(db: Database, memberId: string): Promise<boolean> {
  const access = await loadAccess(db, memberId);
  return (
    (await isOn(db, "notifications", access)) &&
    (await isOn(db, "push-notifications", access))
  );
}

export const PUSH_WAIT_KIND = "push-wait";

/** The delivery this wakes sends every push whose wait is over, so there's nothing else to do. */
export const sendWaitingPushes: Handler = async () => {};

/**
 * Books a delivery for once a wait is over: one for every push whose wait ends
 * in the same slot. It's saved, so it isn't lost when QStash is down. QStash may
 * call a moment before the slot, so the slot is at least that long after the
 * wait, or the push would still be held then.
 */
async function wakeAfter(db: Database, until: Date) {
  const due = slotFor("deadline", new Date(until.getTime() + DUE_EARLY_MS));
  await scheduleJob(db, getQStash(), {
    key: `${PUSH_WAIT_KIND}:${due.toISOString()}`,
    kind: PUSH_WAIT_KIND,
    payload: {},
    timing: "deadline",
    due,
  });
}

/** The wait a push service asks for, when it says it's getting too many or is down. */
function asksToWait(error: unknown): LeftUntil | null {
  const { statusCode, headers } = (error ?? {}) as {
    statusCode?: unknown;
    headers?: Record<string, string | undefined>;
  };
  const until = believedWait([retryAfterTime(headers?.["retry-after"] ?? "")]);
  return (
    until &&
    new LeftUntil(until, `A push service answered ${statusCode}: try later.`)
  );
}

/** The answers that sending again can't change, from the push standard. */
const LASTING = [400, 401, 403, 413];

/**
 * What the push service's answer means: the device's subscription is "gone" for
 * good, or the push was refused in a way that repeating won't change. Null for
 * anything that can pass, such as an outage or too many at once.
 */
export function refusalOf(
  error: unknown,
): "gone" | { status: number; reason: string | null } | null {
  const { statusCode: status, body } = (error ?? {}) as {
    statusCode?: unknown;
    body?: unknown;
  };
  if (status === 404 || status === 410) return "gone";
  if (typeof status !== "number" || !LASTING.includes(status)) return null;
  // Apple names one. Only the word is kept: the rest could quote an address.
  const reason = /"reason"\s*:\s*"(\w{1,40})"/.exec(String(body ?? ""))?.[1];
  return { status, reason: reason ?? null };
}
