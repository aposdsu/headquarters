import { and, eq, lt } from "drizzle-orm";
import type { CallBody } from "../../lib/messages/contract.ts";
import { recordAudit } from "../audit-record.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { auditLog, chats } from "../db/schema.ts";
import { Waiting } from "../jobs/outbox.ts";
import {
  callMessages,
  messagesService,
  ServiceUnavailable,
} from "./service.ts";
import { loadChatState } from "./state.ts";

const ACTION = "messages.restore-chat";

/** A change made in HQ meanwhile can put the service ahead, but not again and again. */
const TRIES = 3;

/**
 * Sends the state a restore asked for, at once and not through the outbox, and
 * answers whether it opened the chat.
 */
async function openAgain(
  db: Database,
  chatId: string,
  restored: string,
): Promise<boolean> {
  const service = messagesService();
  if (!service) return false;
  for (let i = 0; i < TRIES; i += 1) {
    const state = await loadChatState(db, chatId);
    if (!state) return false;
    const { version, closed } = await callMessages(service, "chat", {
      about: chatId,
      body: { state, lines: [], restored },
    });
    if (version === state.version) return !closed;
    // The service holds a higher number: HQ changed the chat just now, or its
    // own database was put back to an earlier day and counts from there.
    await db
      .update(chats)
      .set({ version: version + 1 })
      .where(and(eq(chats.id, chatId), lt(chats.version, version)));
  }
  return false;
}

/** Opens a restored chat with HQ's state, and puts the run in the audit log once. */
export async function chatRestored(
  db: Database,
  { chatId, restoredTo, run }: CallBody<"restored">,
): Promise<boolean> {
  try {
    if (!(await openAgain(db, chatId, run))) return false;
  } catch (error) {
    // Down, or paused for the day. The run says that the chat is still closed.
    if (error instanceof ServiceUnavailable || error instanceof Waiting)
      return false;
    throw error;
  }
  const { timeZone } = await getChapterSettings(db);
  const time = formatChapterTime(
    new Date(restoredTo),
    timeZone,
    "h:mm a 'on' MMM d",
  );
  await db.transaction(async (tx) => {
    // Held, so the same run asking twice at once is still one entry.
    await tx
      .select({ id: chats.id })
      .from(chats)
      .where(eq(chats.id, chatId))
      .for("update");
    const [before] = await tx
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(and(eq(auditLog.action, ACTION), eq(auditLog.requestId, run)));
    if (before) return;
    await recordAudit(
      tx,
      "developer",
      {
        action: ACTION,
        summary: `Restored a chat to ${time}`,
        recordType: "chat",
        recordId: chatId,
        recordName: "",
      },
      undefined,
      { id: run, hash: "" },
    );
  });
  return true;
}
