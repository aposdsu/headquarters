import { z } from "zod";
import type { Line } from "../../lib/messages/contract.ts";
import { id, line } from "../../lib/messages/shapes.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { resendChats } from "./chats.ts";
import { closeConnections, sendChat, sendMembers } from "./jobs.ts";
import { messagesService } from "./service.ts";

// What HQ has to tell the messages service, queued with the change itself.
// A copy of HQ with no service queues nothing. Each job reads the state as it
// is when it's sent, so nothing here holds a name or a device. Each is also
// tried once as soon as the change commits.

export const MESSAGES_CHAT = "messages-chat";
export const MESSAGES_MEMBER = "messages-member";
export const MESSAGES_ACCESS = "messages-access";
export const MESSAGES_SETTINGS = "messages-settings";
export const MESSAGES_RESEND = "messages-resend";
export const MESSAGES_FOLLOW = "messages-follow";
export const MESSAGES_REPORT_GONE = "messages-report-gone";

export const chatPayload = z.object({ chatId: id, lines: z.array(line) });
export const memberPayload = z.object({ memberIds: z.array(id) });
export const accessPayload = memberPayload.extend({
  endedAt: z.number().int(),
});

export const reportGonePayload = z.object({ reportId: id });

export const resendPayload = memberPayload.extend({ every: z.boolean() });

const queue = async (
  tx: Database,
  kind: string,
  payload: unknown,
  key: string = crypto.randomUUID(),
  tryNow?: (db: Database) => Promise<void>,
) => {
  if (!messagesService()) return;
  await queueSideEffect(tx, { key: `${kind}:${key}`, kind, payload }, tryNow);
};

// What a transaction has already queued of the jobs that read the state when
// they run: once is enough, however many of its changes ask for it.
const askedIn = new WeakMap<object, Set<string>>();
function firstAsk(tx: Database, kind: string, payload: unknown): boolean {
  const asked = askedIn.get(tx) ?? new Set();
  askedIn.set(tx, asked);
  const what = `${kind} ${JSON.stringify(payload)}`;
  if (asked.has(what)) return false;
  asked.add(what);
  return true;
}

/** How long a try waits for the service before it's left to a delivery. */
export const TRY_MS = 5_000;

/**
 * Sends a chat's whole state, with the gray lines of this change. `tryNow` is
 * false for a caller that sends it itself and waits for the answer.
 */
export const queueChat = (
  tx: Database,
  chat: { id: string; version: number },
  lines: Line[] = [],
  { tryNow = true } = {},
) => {
  const payload = { chatId: chat.id, lines } satisfies z.input<
    typeof chatPayload
  >;
  return queue(
    tx,
    MESSAGES_CHAT,
    payload,
    chatKey(chat),
    tryNow ? (db) => sendChat(db, payload, { timeoutMs: TRY_MS }) : undefined,
  );
};

const chatKey = (chat: { id: string; version: number }) =>
  `${chat.id}:${chat.version}`;

/** The outbox key of a chat's state at this version. */
export const chatJobKey = (chat: { id: string; version: number }) =>
  `${MESSAGES_CHAT}:${chatKey(chat)}`;

/** Sends these members' states: who they are, what they may do, their devices. */
export async function queueMembers(
  tx: Database,
  memberIds: readonly string[],
  key?: string,
) {
  if (memberIds.length === 0) return;
  const payload = { memberIds: [...memberIds] } satisfies z.input<
    typeof memberPayload
  >;
  if (!key && !firstAsk(tx, MESSAGES_MEMBER, payload)) return;
  await queue(tx, MESSAGES_MEMBER, payload, key, (db) =>
    sendMembers(db, memberIds, { timeoutMs: TRY_MS }),
  );
}

/** Closes whatever connections these members opened before now. */
export async function queueAccessEnded(
  tx: Database,
  memberIds: readonly string[],
  key?: string,
) {
  if (memberIds.length === 0) return;
  const endedAt = now().getTime();
  await queue(
    tx,
    MESSAGES_ACCESS,
    { memberIds: [...memberIds], endedAt } satisfies z.input<
      typeof accessPayload
    >,
    key,
    () => closeConnections(memberIds, endedAt, { timeoutMs: TRY_MS }),
  );
}

/**
 * Sends the one-to-ones these members are in again, or with `every` each chat
 * they are or were in.
 */
export async function queueResend(
  tx: Database,
  memberIds: readonly string[],
  { every = false, key }: { every?: boolean; key?: string } = {},
) {
  if (memberIds.length === 0) return;
  const payload = { memberIds: [...memberIds], every } satisfies z.input<
    typeof resendPayload
  >;
  if (!key && !firstAsk(tx, MESSAGES_RESEND, payload)) return;
  await queue(tx, MESSAGES_RESEND, payload, key, (db) =>
    resendChats(db, payload, { timeoutMs: TRY_MS }),
  );
}

/**
 * A switch was changed from someone's computer, which knows neither whether the
 * app has a messages service nor what a switch nobody set means there. So it's
 * queued whatever this copy has, and the app works out who it's on for.
 */
export const queueFollow = (tx: Database) =>
  queueSideEffect(tx, {
    key: `${MESSAGES_FOLLOW}:${crypto.randomUUID()}`,
    kind: MESSAGES_FOLLOW,
    payload: {},
  });

/** Has the service delete what it kept for a report HQ no longer has. */
export const queueReportGone = (tx: Database, reportId: string) =>
  queue(
    tx,
    MESSAGES_REPORT_GONE,
    { reportId } satisfies z.input<typeof reportGonePayload>,
    reportId,
  );

/** Only the live app says its name and address, so a preview's copy sends no push. */
export async function queueSettings(tx: Database, key?: string) {
  if (process.env.VERCEL_ENV !== "production") return;
  await queue(tx, MESSAGES_SETTINGS, {}, key);
}
