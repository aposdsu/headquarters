import { z } from "zod";
import type { Line } from "../../lib/messages/contract.ts";
import { id, line } from "../../lib/messages/shapes.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { messagesService } from "./service.ts";

// What HQ has to tell the messages service, queued with the change itself.
// A copy of HQ with no service queues nothing. Each job reads the state as it
// is when it's sent, so nothing here holds a name or a device.

export const MESSAGES_CHAT = "messages-chat";
export const MESSAGES_MEMBER = "messages-member";
export const MESSAGES_ACCESS = "messages-access";
export const MESSAGES_SETTINGS = "messages-settings";
export const MESSAGES_FOLLOW = "messages-follow";

export const chatPayload = z.object({ chatId: id, lines: z.array(line) });
export const memberPayload = z.object({ memberIds: z.array(id) });
export const accessPayload = memberPayload.extend({
  endedAt: z.number().int(),
});

export const followPayload = z.object({
  lost: z.array(id),
  gained: z.array(id),
});

const queue = async (
  tx: Database,
  kind: string,
  payload: unknown,
  key: string = crypto.randomUUID(),
) => {
  if (!messagesService()) return;
  await queueSideEffect(tx, { key: `${kind}:${key}`, kind, payload });
};

/** Sends a chat's whole state, with the gray lines of this change. */
export const queueChat = (
  tx: Database,
  chat: { id: string; version: number },
  lines: Line[] = [],
) =>
  queue(
    tx,
    MESSAGES_CHAT,
    { chatId: chat.id, lines } satisfies z.input<typeof chatPayload>,
    chatKey(chat),
  );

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
  await queue(
    tx,
    MESSAGES_MEMBER,
    { memberIds: [...memberIds] } satisfies z.input<typeof memberPayload>,
    key,
  );
}

/** Closes whatever connections these members opened before now. */
export async function queueAccessEnded(
  tx: Database,
  memberIds: readonly string[],
  key?: string,
) {
  if (memberIds.length === 0) return;
  await queue(
    tx,
    MESSAGES_ACCESS,
    {
      memberIds: [...memberIds],
      endedAt: now().getTime(),
    } satisfies z.input<typeof accessPayload>,
    key,
  );
}

/** Whoever gained or lost Messages, for the app to tell the service about, whether or not this copy has one. */
export async function queueFollow(
  tx: Database,
  lost: string[],
  gained: string[],
) {
  if (lost.length + gained.length === 0) return;
  await queueSideEffect(tx, {
    key: `${MESSAGES_FOLLOW}:${crypto.randomUUID()}`,
    kind: MESSAGES_FOLLOW,
    payload: { lost, gained } satisfies z.input<typeof followPayload>,
  });
}

/** Only the live app says its name and address, so a preview's copy sends no push. */
export async function queueSettings(tx: Database, key?: string) {
  if (process.env.VERCEL_ENV !== "production") return;
  await queue(tx, MESSAGES_SETTINGS, {}, key);
}
