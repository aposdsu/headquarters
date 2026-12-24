import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { accounts, members, signInMethods } from "../db/schema.ts";
import { queueGoogleSignInEmail } from "../email/google-sign-in.ts";
import { endGoogleSignIn } from "../google/sign-in.ts";
import { defineAction, InvalidInput } from "./define.ts";

// Signing in with Google. Connecting is Better Auth's (server/auth.ts); this
// is what a member does afterwards.

/**
 * Deletes the member's Google sign-in connection and the tokens kept with it.
 * Refused while they have no password, so Google is never their only way in.
 * Their Google Calendar connection is a separate one and stays.
 * Disconnecting when nothing is connected changes nothing.
 */
export const disconnectGoogleSignIn = defineAction({
  name: "google-sign-in.disconnect",
  input: z.object({}),
  permission: "any-member",
  feature: "google-sign-in",
  run: async ({ tx, actor }) => {
    const [member] = await tx
      .select({ accountId: accounts.id, email: accounts.email })
      .from(members)
      .innerJoin(accounts, eq(accounts.id, members.accountId))
      .where(eq(members.id, actor.memberId));
    if (!member) return { memberId: actor.memberId, removed: false };
    const { accountId } = member;

    const [password] = await tx
      .select({ id: signInMethods.id })
      .from(signInMethods)
      .where(
        and(
          eq(signInMethods.userId, accountId),
          eq(signInMethods.providerId, "credential"),
          isNotNull(signInMethods.password),
        ),
      );
    if (!password) {
      throw new InvalidInput(
        "password",
        "Set a password before disconnecting Google, so you can still sign in.",
      );
    }
    const removed = await endGoogleSignIn(tx, accountId);
    if (removed) {
      await queueGoogleSignInEmail(tx, {
        memberId: actor.memberId,
        connected: false,
        to: member.email,
      });
    }
    return { memberId: actor.memberId, removed };
  },
  audit: (_input, { memberId, removed }) =>
    removed
      ? {
          summary: "Disconnected Google sign-in",
          recordType: "member",
          recordId: memberId,
          recordName: "Google sign-in",
        }
      : null,
});
