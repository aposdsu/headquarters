import { APIError, getOAuthState } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { recordAudit } from "../audit-record.ts";
import type { Database } from "../db/index.ts";
import { accounts, members, sessions, signInMethods } from "../db/schema.ts";
import { queueGoogleCalendarEmail } from "../email/google-calendar.ts";
import { queueGoogleSignInEmail } from "../email/google-sign-in.ts";
import { forgetGoogleCalendar } from "../actions/google-calendar.ts";
import { queueSideEffect, transactionThenDeliver } from "../jobs/outbox.ts";
import { CALENDAR_PROVIDER } from "./member-calendar.ts";
import { ADDING_SCOPE, addingSwitchedOn, granted } from "./member-copies.ts";
import { SIGN_IN_PROVIDER } from "./sign-in.ts";

type Saved = {
  id: string;
  userId: string;
  providerId: string;
  /** The Google account; for Google Calendar, its address. */
  accountId: string;
  scope?: string | null;
};

/**
 * Better Auth's hook after a way of signing in is saved: when it's Google
 * sign-in or Google Calendar, notes it in the audit log and emails the member.
 * The session it was started from can have ended while they were on Google's
 * screen or as it was saved, by a new password or an officer's reset, and
 * those disconnect Google. So it waits for one being saved, and undoes the
 * connection if the session is gone.
 *
 * Connecting a Google Calendar that is already connected saves over it
 * (`updated`), and that counts as connecting it again. Signing in with Google
 * saves over its connection too, which doesn't.
 */
export async function googleConnected(
  db: Database,
  saved: Saved,
  { updated = false } = {},
) {
  const calendar = saved.providerId === CALENDAR_PROVIDER;
  if (!calendar && saved.providerId !== SIGN_IN_PROVIDER) return;
  if (updated && !calendar) return;
  const state = await getOAuthState();
  // Only a member connecting it from Settings, not HQ renewing its tokens.
  if (updated && !state?.link) return;
  const startedIn = state?.serverContext?.sessionId;
  const undo = () =>
    calendar
      ? transactionThenDeliver(db, (tx) => forgetCalendar(tx, saved.userId))
      : db.delete(signInMethods).where(eq(signInMethods.id, saved.id));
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
      calendar
        ? {
            action: "google-calendar.connect",
            summary: "Connected Google Calendar",
            recordType: "member",
            recordId: member.id,
            recordName: "Google Calendar",
          }
        : {
            action: "google-sign-in.connect",
            summary: "Connected Google sign-in",
            recordType: "member",
            recordId: member.id,
            recordName: "Google sign-in",
          },
    );
    if (calendar) {
      await queueGoogleCalendarEmail(tx, {
        memberId: member.id,
        to: account.email,
        googleAccount: saved.accountId,
        // Asked for only while adding is switched on.
        adding:
          (await addingSwitchedOn(tx)) &&
          granted({ scope: saved.scope ?? null }).includes(ADDING_SCOPE),
      });
    } else {
      await queueGoogleSignInEmail(tx, {
        memberId: member.id,
        connected: true,
        to: account.email,
      });
    }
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

/**
 * Forgets a Google Calendar connection that wasn't kept, with everything kept
 * from it, and queues revoking what Google granted, as Disconnect does.
 */
async function forgetCalendar(tx: Database, accountId: string) {
  const [member] = await tx
    .select({ id: members.id })
    .from(members)
    .where(eq(members.accountId, accountId));
  if (member) {
    await forgetGoogleCalendar(
      tx,
      { id: member.id, accountId },
      { mayReconnect: true },
    );
    return;
  }
  // An account without a member keeps nothing else of it.
  const gone = await tx
    .delete(signInMethods)
    .where(
      and(
        eq(signInMethods.userId, accountId),
        eq(signInMethods.providerId, CALENDAR_PROVIDER),
      ),
    )
    .returning({
      id: signInMethods.id,
      refreshToken: signInMethods.refreshToken,
      accessToken: signInMethods.accessToken,
    });
  for (const connection of gone) {
    const token = connection.refreshToken ?? connection.accessToken;
    if (!token) continue;
    await queueSideEffect(tx, {
      key: `google-calendar-revoke:${connection.id}`,
      kind: "google-calendar-revoke",
      payload: { connectionId: connection.id, token },
    });
  }
}
