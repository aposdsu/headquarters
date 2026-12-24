import { and, eq, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { z } from "zod";
import type { Line } from "../../lib/messages/contract.ts";
import { id, line } from "../../lib/messages/shapes.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { outbox } from "../db/schema.ts";
import { isOnForAnyoneNow } from "../features/check.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { resendChats } from "./chats.ts";
import {
  closeConnections,
  sendChat,
  sendMembers,
  sendSettings,
} from "./jobs.ts";
import { eraseChat, eraseMembers } from "./retention.ts";
import { messagesService } from "./service.ts";

// What HQ has to tell the messages service, queued with the change itself.
// A copy of HQ with no service queues nothing, and neither does any while
// Messages is off for everyone: a service that isn't online yet would refuse
// each of them, every day. Turning it on tells the service what it missed.
// Each job reads the state as it
// is when it's sent, so nothing here holds a name or a device. Each is also
// tried once as soon as the change commits.

export const MESSAGES_CHAT = "messages-chat";
export const MESSAGES_MEMBER = "messages-member";
export const MESSAGES_ACCESS = "messages-access";
export const MESSAGES_SETTINGS = "messages-settings";
export const MESSAGES_RESEND = "messages-resend";
export const MESSAGES_FOLLOW = "messages-follow";
export const MESSAGES_REPORT_GONE = "messages-report-gone";
export const MESSAGES_ACCOUNT_DELETED = "messages-account-deleted";
export const MESSAGES_CHAT_DELETED = "messages-chat-deleted";
export const MESSAGES_CHECK = "messages-check";
export const MESSAGES_ARCHIVE = "messages-archive";
export const MESSAGES_EVENT_CHATS = "messages-event-chats";

export const chatPayload = z.object({ chatId: id, lines: z.array(line) });
export const memberPayload = z.object({ memberIds: z.array(id) });
export const chatDeletedPayload = z.object({ chatId: id });
export const accessPayload = memberPayload.extend({
  endedAt: z.number().int(),
});

export const reportGonePayload = z.object({ reportId: id });

export const resendPayload = memberPayload.extend({ every: z.boolean() });
/** Events whose chats have someone to add, and who had just signed up for them. */
export const eventFollowPayload = z.object({
  changes: z.array(z.object({ eventId: id, signedUp: z.array(id) })),
});

/** What Messages was before: "unset" when nobody had ever set its switch. */
const was = z.enum(["on", "off", "unset"]);
export const followPayload = z.object({
  was: was.default("on"),
  /** It was the push notifications switch. */
  pushes: z.boolean().optional(),
});

type Queued = {
  key?: string;
  /**
   * Queued although Messages is off for everyone: for people who had it, whose
   * access has to end, for a deleted member, and for what was kept for a
   * report that's gone.
   */
  whileOff?: boolean;
};

async function queue(
  tx: Database,
  kind: string,
  payload: unknown,
  { key, whileOff, once }: Queued & { once?: boolean },
  tryNow?: (db: Database) => Promise<void>,
) {
  if (!messagesService()) return;
  if (!whileOff && !(await isOnForAnyoneNow(tx, "messages"))) return;
  if (once && !key && !firstAsk(tx, kind, payload)) return;
  await queueSideEffect(
    tx,
    { key: `${kind}:${key ?? crypto.randomUUID()}`, kind, payload },
    tryNow,
  );
}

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

/** A connection, and the pass that reopens it, last this long at most. */
const LONGEST_MS = 12 * 60 * 60_000;

/**
 * The kinds of job that are worth nothing once nobody can be connected. Never
 * members' states or the chats sent again: while Messages is off those are only
 * from someone losing it or being deleted, and they take a name or a device out
 * of the service. They read the state as they run, so a late one does no harm.
 */
const WORTH_NOTHING_LATER = [
  MESSAGES_CHAT,
  MESSAGES_ACCESS,
  MESSAGES_SETTINGS,
  MESSAGES_FOLLOW,
  MESSAGES_CHECK,
  MESSAGES_ARCHIVE,
];

/**
 * Takes away jobs of those kinds that are still waiting while Messages is off
 * for everyone. The ones from the last 12 hours stay, since one may be ending
 * the access of someone who's still connected.
 */
export async function dropWaiting(tx: Database): Promise<void> {
  if (await isOnForAnyoneNow(tx, "messages")) return;
  const at = now();
  await tx
    .delete(outbox)
    .where(
      and(
        inArray(outbox.kind, WORTH_NOTHING_LATER),
        isNull(outbox.doneAt),
        lt(outbox.createdAt, new Date(at.getTime() - LONGEST_MS)),
        or(isNull(outbox.claimedUntil), lt(outbox.claimedUntil, at)),
      ),
    );
}

/** How long a try waits for the service before it's left to a delivery. */
export const TRY_MS = 5_000;

/**
 * Sends a chat's whole state, with the gray lines of this change. `tryNow` is
 * false for a caller that sends it itself and waits for the answer. `key` names
 * what happened, for a job that can ask for the same lines again.
 */
export const queueChat = (
  tx: Database,
  chat: { id: string; version: number },
  lines: Line[] = [],
  {
    tryNow = true,
    key = chatKey(chat),
  }: { tryNow?: boolean; key?: string } = {},
) => {
  const payload = { chatId: chat.id, lines } satisfies z.input<
    typeof chatPayload
  >;
  return queue(
    tx,
    MESSAGES_CHAT,
    payload,
    { key },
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
  how: Queued = {},
) {
  if (memberIds.length === 0) return;
  const payload = { memberIds: [...memberIds] } satisfies z.input<
    typeof memberPayload
  >;
  await queue(tx, MESSAGES_MEMBER, payload, { ...how, once: true }, (db) =>
    sendMembers(db, memberIds, { timeoutMs: TRY_MS }),
  );
}

/** Closes whatever connections these members opened before now. */
export async function queueAccessEnded(
  tx: Database,
  memberIds: readonly string[],
  how: Queued = {},
) {
  if (memberIds.length === 0) return;
  const endedAt = now().getTime();
  await queue(
    tx,
    MESSAGES_ACCESS,
    { memberIds: [...memberIds], endedAt } satisfies z.input<
      typeof accessPayload
    >,
    how,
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
  { every = false, ...how }: Queued & { every?: boolean } = {},
) {
  if (memberIds.length === 0) return;
  const payload = { memberIds: [...memberIds], every } satisfies z.input<
    typeof resendPayload
  >;
  await queue(tx, MESSAGES_RESEND, payload, { ...how, once: true }, (db) =>
    resendChats(db, payload, { timeoutMs: TRY_MS }),
  );
}

/** Has the service erase a member whose account was deleted. Once for each. */
export async function queueErase(
  tx: Database,
  memberId: string,
  how: Pick<Queued, "whileOff">,
) {
  const payload = { memberIds: [memberId] } satisfies z.input<
    typeof memberPayload
  >;
  await queue(
    tx,
    MESSAGES_ACCOUNT_DELETED,
    payload,
    { ...how, key: memberId },
    () => eraseMembers(payload.memberIds, { timeoutMs: TRY_MS }),
  );
}

/** The outbox key of the job that erases a deleted member. */
export const memberErasedKey = (memberId: string) =>
  `${MESSAGES_ACCOUNT_DELETED}:${memberId}`;

/**
 * Has the service erase a chat, in the transaction that deletes it from HQ. The
 * row stays when it's done: it's how HQ knows that it deleted the chat, and not
 * that its own list is missing one.
 */
export const queueEraseChat = (tx: Database, chatId: string) =>
  queue(
    tx,
    MESSAGES_CHAT_DELETED,
    { chatId } satisfies z.input<typeof chatDeletedPayload>,
    // The chat is gone from HQ, so this can't be left out for any reason.
    { key: chatId, whileOff: true },
    () => eraseChat(chatId, { timeoutMs: TRY_MS }),
  );

/** The outbox key of the job that erases a deleted chat. */
export const chatErasedKey = (chatId: string) =>
  `${MESSAGES_CHAT_DELETED}:${chatId}`;

/**
 * Compares every chat with the service. Once a day, however often it's asked,
 * in place of an earlier day's that never got through.
 */
export async function queueCheck(tx: Database, day: string): Promise<void> {
  await tx
    .delete(outbox)
    .where(
      and(
        eq(outbox.kind, MESSAGES_CHECK),
        ne(outbox.key, `${MESSAGES_CHECK}:${day}`),
        isNull(outbox.doneAt),
        or(isNull(outbox.claimedUntil), lt(outbox.claimedUntil, now())),
      ),
    );
  await queue(tx, MESSAGES_CHECK, {}, { key: day });
}

/** Archives the chats of events a week ago. Once a day, however often it's asked. */
export const queueArchive = (tx: Database, day: string) =>
  queue(tx, MESSAGES_ARCHIVE, {}, { key: day });

/**
 * Brings these events' chats in step once the change is saved. It only changes
 * HQ's own rows, so it's queued whether or not there's a service.
 */
export const queueEventFollow = (
  tx: Database,
  changes: readonly { eventId: string; signedUp: readonly string[] }[],
  tryNow: (db: Database) => Promise<void>,
) =>
  queueSideEffect(
    tx,
    {
      key: `${MESSAGES_EVENT_CHATS}:${crypto.randomUUID()}`,
      kind: MESSAGES_EVENT_CHATS,
      payload: {
        changes: changes.map(({ eventId, signedUp }) => ({
          eventId,
          signedUp: [...signedUp],
        })),
      } satisfies z.input<typeof eventFollowPayload>,
    },
    tryNow,
  );

/**
 * A switch was changed from someone's computer, which knows neither whether the
 * app has a messages service nor what a switch nobody set means there. So it's
 * queued whatever this copy has, and the app works out who it's on for.
 */
export const queueFollow = (
  tx: Database,
  switched: z.output<typeof followPayload>,
) =>
  queueSideEffect(tx, {
    key: `${MESSAGES_FOLLOW}:${crypto.randomUUID()}`,
    kind: MESSAGES_FOLLOW,
    payload: switched satisfies z.input<typeof followPayload>,
  });

/** Has the service delete what it kept for a report HQ no longer has. */
export const queueReportGone = (tx: Database, reportId: string) =>
  queue(
    tx,
    MESSAGES_REPORT_GONE,
    { reportId } satisfies z.input<typeof reportGonePayload>,
    { key: reportId, whileOff: true },
  );

/** Only the live app says its name and address, so a preview's copy sends no push. */
export async function queueSettings(tx: Database) {
  if (process.env.VERCEL_ENV !== "production") return;
  await queue(tx, MESSAGES_SETTINGS, {}, { once: true }, (db) =>
    sendSettings(db, { timeoutMs: TRY_MS }),
  );
}
