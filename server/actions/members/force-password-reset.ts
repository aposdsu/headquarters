import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "../../clock.ts";
import type { Database } from "../../db/index.ts";
import {
  FORCE_RESET_ACTION,
  forgetResetLinks,
  queueOfficerResetEmail,
} from "../../email/password-reset.ts";
import { accounts, admins, members } from "../../db/schema.ts";
import {
  memberName,
  memberNameColumns,
  shownFirstName,
} from "../../members/name.ts";
import { can } from "../../permissions/check.ts";
import { resetOffer } from "../../forced-reset.ts";
import { endGoogleSignIn } from "../../google/sign-in.ts";
import { endSessions } from "../../sessions.ts";
import { countOfficerWork } from "../../officer-limits.ts";
import { forgetWrongPasswords } from "../../sign-in-limits.ts";
import {
  defineAction,
  defineSystemAction,
  InvalidInput,
  NotFound,
} from "../define.ts";

/**
 * Signs a member out everywhere and stops their old password working, then
 * queues the email with a link to set a new one, naming who reset it.
 */
async function forceReset(
  tx: Database,
  memberId: string,
  by: { byMemberId: string } | { bySystemAdmin: string },
) {
  const [member] = await tx
    .select({ ...memberNameColumns, accountId: members.accountId })
    .from(members)
    .where(eq(members.id, memberId));
  if (!member?.accountId) throw new NotFound("That member");
  if ((await resetOffer(tx, member.id)).blocked) {
    throw new InvalidInput(
      "memberId",
      `${shownFirstName(member)} hasn't set a password yet, so there's none to reset.`,
    );
  }
  // The account before its sessions, as every other change locks them. The
  // email can have changed while this waited for the account.
  const [account] = await tx
    .update(accounts)
    .set({ passwordResetForcedAt: now() })
    .where(eq(accounts.id, member.accountId))
    .returning({ email: accounts.email });
  if (!account) throw new NotFound("That member");
  const googleEnded = await endGoogleSignIn(tx, member.accountId);
  await endSessions(tx, member.accountId);
  await forgetWrongPasswords(tx, account.email);
  // Only the link in this reset's own email sets the new password.
  await forgetResetLinks(tx, member.accountId);
  await queueOfficerResetEmail(tx, {
    accountId: member.accountId,
    googleEnded,
    ...by,
  });
  return { id: member.id, name: memberName(member) };
}

// The member's name only, never the link.
const forcedResetAudit = (
  _input: unknown,
  member: { id: string; name: string },
) => ({
  summary: "Forced a member's password reset",
  recordType: "member",
  recordId: member.id,
  recordName: member.name,
  verb: "reset" as const,
  // The member's name only, never the link.
  change: { field: "Password", withheld: true as const },
});

/**
 * Signs a member out everywhere and stops their old password working, then
 * emails them a link to set a new one, through the outbox. Their old password
 * gets them the "Set a new password" page until they use the link.
 */
export const forcePasswordReset = defineAction({
  name: FORCE_RESET_ACTION,
  input: z.object({ memberId: z.uuid() }),
  permission: "force-a-password-reset",
  feature: "force-password-reset",
  lastAdminCheck: true,
  run: async ({ tx, actor, input }) => {
    await countOfficerWork(tx, "password-resets", actor.memberId);
    return forceReset(tx, input.memberId, { byMemberId: actor.memberId });
  },
  audit: forcedResetAudit,
});

/**
 * The system admin forcing an admin's password reset, from the Admins page:
 * the same reset and email, naming the system admin. It goes through for the
 * only admin too, since they can still set a new password from the email.
 */
export const forceAdminPasswordResetAsSystemAdmin = defineSystemAction({
  name: FORCE_RESET_ACTION,
  input: z.object({ memberId: z.uuid() }),
  run: async ({ tx, input, by }) => {
    const [admin] = await tx
      .select({ id: admins.memberId })
      .from(admins)
      .where(eq(admins.memberId, input.memberId));
    if (!by || !admin) throw new NotFound("That admin");
    return forceReset(tx, input.memberId, { bySystemAdmin: by });
  },
  audit: forcedResetAudit,
});
