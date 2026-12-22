import { and, eq, isNull, like, or } from "drizzle-orm";
import { z } from "zod";
import {
  adminLevels,
  TWO_STEP_LEVELS,
  twoStepSummary,
} from "../../lib/two-step.ts";
import type { Database } from "../db/index.ts";
import {
  accounts,
  admins,
  members,
  sessions,
  twoFactors,
  verifications,
} from "../db/schema.ts";
import { queueTwoStepResetEmail } from "../email/two-step-reset.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { forgetDevices } from "../notifications/devices.ts";
import { changeKey } from "../two-step-auth.ts";
import { saveTwoStepSettings } from "../two-step.ts";
import {
  defineAction,
  defineSystemAction,
  Forbidden,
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
  run: ({ tx, input }) => saveTwoStepSettings(tx, input),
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

async function isAdmin(tx: Database, memberId: string) {
  const [admin] = await tx
    .select({ memberId: admins.memberId })
    .from(admins)
    .where(eq(admins.memberId, memberId));
  return Boolean(admin);
}

/**
 * Takes away the authenticator app or emailed codes, the backup codes and any
 * remembered device, signs them out everywhere, and emails them. From then on
 * the password alone signs them in, until they set it up again.
 */
async function clearTwoStep(
  tx: Database,
  memberId: string,
  byMemberId: string | null,
): Promise<Reset> {
  const [member] = await tx
    .select({
      ...memberNameColumns,
      accountId: accounts.id,
      email: accounts.email,
      setUp: accounts.twoFactorEnabled,
      bouncedAt: members.emailBouncedAt,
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

  await tx.delete(twoFactors).where(eq(twoFactors.userId, accountId));
  await tx
    .update(accounts)
    .set({ twoFactorEnabled: false })
    .where(eq(accounts.id, accountId));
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
  await tx.delete(sessions).where(eq(sessions.userId, accountId));
  await forgetDevices(tx, accountId);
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
 * An officer resetting a member's. Never an admin's: an admin can change every
 * permission, so an officer who could reset theirs would be one password away
 * from all of it. Never their own: someone at a computer left signed in could
 * use that to drop the code.
 */
export const resetTwoStep = defineAction({
  name: "members.reset-two-step",
  input: resetInput,
  permission: "force-a-password-reset",
  feature: "force-password-reset",
  run: async ({ tx, actor, input }) => {
    if (input.memberId === actor.memberId) throw new Forbidden();
    if (await isAdmin(tx, input.memberId)) throw new Forbidden();
    return clearTwoStep(tx, input.memberId, actor.memberId);
  },
  audit: resetAudit,
});

/** The system admin resetting an admin's. Members' are the officers' to reset. */
export const resetAdminTwoStepAsSystemAdmin = defineSystemAction({
  name: "members.reset-two-step",
  input: resetInput,
  run: async ({ tx, input }) => {
    if (!(await isAdmin(tx, input.memberId))) throw new NotFound("That admin");
    return clearTwoStep(tx, input.memberId, null);
  },
  audit: resetAudit,
});
