import { APIError, getOAuthState } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { recordAudit } from "../audit-record.ts";
import type { Database } from "../db/index.ts";
import { accounts, members, sessions, signInMethods } from "../db/schema.ts";
import { queueGoogleSignInEmail } from "../email/google-sign-in.ts";
import { transactionThenDeliver } from "../jobs/outbox.ts";
import { SIGN_IN_PROVIDER } from "./sign-in.ts";

/**
 * Better Auth's hook after a way of signing in is saved: when it's Google,
 * notes it in the audit log and emails the member. The session it was started
 * from can have ended while they were on Google's screen or as it was saved,
 * by a new password or an officer's reset, and those disconnect Google. So it
 * waits for one being saved, and undoes the connection if the session is gone.
 */
export async function googleConnected(
  db: Database,
  saved: { id: string; userId: string; providerId: string },
) {
  if (saved.providerId !== SIGN_IN_PROVIDER) return;
  const state = await getOAuthState();
  const startedIn = state?.serverContext?.sessionId;
  const undo = () =>
    db.delete(signInMethods).where(eq(signInMethods.id, saved.id));
  const kept = await transactionThenDeliver(db, async (tx) => {
    const [account] = await tx
      .select({ email: accounts.email })
      .from(accounts)
      .where(eq(accounts.id, saved.userId))
      .for("update");
    const [session] =
      typeof startedIn === "string"
        ? await tx
            .select({ id: sessions.id })
            .from(sessions)
            .where(
              and(
                eq(sessions.id, startedIn),
                eq(sessions.userId, saved.userId),
              ),
            )
        : [];
    const [member] = await tx
      .select({ id: members.id })
      .from(members)
      .where(eq(members.accountId, saved.userId));
    if (!account || !session || !member) return false;
    await recordAudit(
      tx,
      { memberId: member.id },
      {
        action: "google-sign-in.connect",
        summary: "Connected Google sign-in",
        recordType: "member",
        recordId: member.id,
        recordName: "Google sign-in",
      },
    );
    await queueGoogleSignInEmail(tx, {
      memberId: member.id,
      connected: true,
      to: account.email,
    });
    return true;
  }).catch(async (error: unknown) => {
    // Never connected without the member being told.
    await undo();
    throw error;
  });
  if (kept) return;
  await undo();
  const back = new URL(state?.errorURL ?? "/", "http://hq.invalid");
  back.searchParams.set("error", "unable_to_link_account");
  throw new APIError("FOUND", undefined, {
    Location: `${back.pathname}${back.search}`,
  });
}
