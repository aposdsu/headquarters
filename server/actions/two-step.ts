import { and, eq, isNull, like, or } from "drizzle-orm";
import { z } from "zod";
import {
  adminLevels,
  TWO_STEP_LEVELS,
  twoStepSummary,
} from "../../lib/two-step.ts";
import type { Database } from "../db/index.ts";
import { accounts, members, twoFactors, verifications } from "../db/schema.ts";
import { now } from "../clock.ts";
import { cancelEmailChange } from "../email-change.ts";
import { queueTwoStepResetEmail } from "../email/two-step-reset.ts";
import {
  memberName,
  memberNameColumns,
  shownFirstName,
} from "../members/name.ts";
import {
  givesPermissions,
  twoStepResetHeld,
} from "../members/sign-in-guard.ts";
import { keepingAccessInStep } from "../messages/access.ts";
import { lockMembers } from "../members/lock.ts";
import { endSessions } from "../sessions.ts";
import { forgetCodes } from "../sign-in-limits.ts";
import { changeKey } from "../two-step-auth.ts";
import { saveTwoStepSettings } from "../two-step.ts";
import {
  defineAction,
  defineSystemAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type AuditEntry,
} from "./define.ts";

// The system admin's two-step sign-in rules, which only the system admin
// changes (its Settings page's Server Action checks the visit first), and
// resetting it for someone who has lost their phone and their backup codes.

const level = z.enum(TWO_STEP_LEVELS);

const input = z
  .object({
    everyone: level,
    admins: level,
    app: z.boolean(),
    email: z.boolean(),
  })
  .refine((i) => i.app || i.email, {
    path: ["kinds"],
    message: "Choose at least one kind.",
  })
  // Admins never get less than everyone.
  .refine((i) => adminLevels(i.everyone).includes(i.admins), {
    path: ["admins"],
    message: "Can't be lower than Everyone's setting.",
  });

export const saveTwoStepSettingsAsSystemAdmin = defineSystemAction({
  name: "accounts.two-step-settings",
  input,
  // Someone it's now required of can't open anything until they set it up.
  run: ({ tx, input }) =>
    keepingAccessInStep(tx, () => saveTwoStepSettings(tx, input)),
  audit: (input) => ({
    summary: `Set two-step sign-in to ${twoStepSummary(input).toLowerCase()}`,
    recordType: "two-step-settings",
    recordId: "two-step-sign-in",
    recordName: "Two-step sign-in",
  }),
});

type Reset = {
  id: string;
  name: string;
  /** False when they hadn't set it up, or it was just reset. */
  changed: boolean;
  emailed: boolean;
};

const resetInput = z.object({ memberId: z.uuid() });

/**
 * Takes away the authenticator app or emailed codes, the backup codes and any
 * remembered device, signs them out everywhere, and emails them. From then on
 * the password alone signs them in, until they set it up again. A sign-in email
 * change waiting on its link is dropped, and an officer can't reset it within a
 * day of changing the email.
 */
async function clearTwoStep(
  tx: Database,
  memberId: string,
  byMemberId: string | null,
): Promise<Reset> {
  // First, in the order email-change.ts gives.
  await lockMembers(tx, [memberId], "no key update");
  const [member] = await tx
    .select({
      ...memberNameColumns,
      accountId: accounts.id,
      email: accounts.email,
      setUp: accounts.twoFactorEnabled,
      bouncedAt: members.emailBouncedAt,
      emailChangedAt: accounts.emailChangedByOfficerAt,
    })
    .from(members)
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(and(eq(members.id, memberId), isNull(members.removedAt)))
    // Two resets at once take turns, so the second finds nothing to do.
    .for("update", { of: accounts });
  if (!member) throw new NotFound("That member");
  const { accountId } = member;
  const reset = { id: memberId, name: memberName(member) };
  if (!member.setUp) return { ...reset, changed: false, emailed: false };
  const held =
    byMemberId &&
    (await twoStepResetHeld(tx, shownFirstName(member), member.emailChangedAt));
  if (held) throw new InvalidInput("memberId", held);

  await tx.delete(twoFactors).where(eq(twoFactors.userId, accountId));
  await tx
    .update(accounts)
    .set({ twoFactorEnabled: false, twoStepResetAt: now() })
    .where(eq(accounts.id, accountId));
  await cancelEmailChange(tx, memberId);
  // Better Auth keeps remembered devices and sign-ins waiting for their code
  // here, as well as things a reset leaves alone, such as password links.
  await tx
    .delete(verifications)
    .where(
      or(
        eq(verifications.identifier, changeKey(accountId)),
        and(
          eq(verifications.value, accountId),
          or(
            like(verifications.identifier, "trust-device-%"),
            like(verifications.identifier, "2fa-%"),
          ),
        ),
      ),
    );
  await endSessions(tx, accountId);
  await forgetCodes(tx, accountId);
  await queueTwoStepResetEmail(tx, {
    memberId,
    byMemberId,
    to: member.email,
  });
  return { ...reset, changed: true, emailed: !member.bouncedAt };
}

const resetAudit = (_input: unknown, member: Reset): AuditEntry | null =>
  member.changed
    ? {
        summary: "Reset a member's two-step sign-in",
        recordType: "member",
        recordId: member.id,
        recordName: member.name,
      }
    : null;

/**
 * An officer resetting a member's. Never that of someone who can change
 * permissions, and never their own: someone at a computer left signed in could
 * use that to drop the code.
 */
export const resetTwoStep = defineAction({
  name: "members.reset-two-step",
  input: resetInput,
  permission: "force-a-password-reset",
  feature: "force-password-reset",
  run: async ({ tx, actor, input }) => {
    if (input.memberId === actor.memberId) throw new Forbidden();
    if (await givesPermissions(tx, input.memberId)) throw new Forbidden();
    return clearTwoStep(tx, input.memberId, actor.memberId);
  },
  audit: resetAudit,
});

/**
 * The system admin resetting that of someone who can change permissions, an
 * admin or not. Everyone else's are the officers' to reset.
 */
export const resetAdminTwoStepAsSystemAdmin = defineSystemAction({
  name: "members.reset-two-step",
  input: resetInput,
  run: async ({ tx, input }) => {
    if (!(await givesPermissions(tx, input.memberId))) {
      throw new NotFound("That admin");
    }
    return clearTwoStep(tx, input.memberId, null);
  },
  audit: resetAudit,
});
