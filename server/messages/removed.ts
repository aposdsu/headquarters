import { and, eq, sql } from "drizzle-orm";
import type { CallBody } from "../../lib/messages/contract.ts";
import { recordAudit } from "../audit-record.ts";
import type { Database } from "../db/index.ts";
import { auditLog, chats } from "../db/schema.ts";

const ACTION = "chapter-chats.remove-message";

/**
 * Puts in the audit log that someone removed another member's message in a
 * chapter chat: who and when, never whose or what it said. The messages service
 * asks until it's answered, so the same key again writes nothing.
 */
export async function recordRemoved(
  db: Database,
  { key, chatId, byMemberId, at }: CallBody<"removed">,
): Promise<void> {
  await db.transaction(async (tx) => {
    // Held by the key and not by the chat, which may have been deleted since.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`${ACTION}:${key}`}))`,
    );
    const [before] = await tx
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(and(eq(auditLog.action, ACTION), eq(auditLog.requestId, key)));
    if (before) return;
    const [chat] = await tx
      .select({ name: chats.name })
      .from(chats)
      .where(eq(chats.id, chatId));
    await recordAudit(
      tx,
      { memberId: byMemberId },
      {
        action: ACTION,
        summary: "Removed a message in a chapter chat",
        recordType: "chat",
        recordId: chatId,
        recordName: chat?.name ?? "",
      },
      new Date(at),
      { id: key, hash: "" },
    );
  });
}
