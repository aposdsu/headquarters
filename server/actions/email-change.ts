import { randomBytes } from "node:crypto";
import { and, eq, isNull, like, lte, or } from "drizzle-orm";
import { z } from "zod";
import { createAuth, RESET_LINK_SECONDS } from "../auth.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accounts,
  members,
  signInMethods,
  verifications,
} from "../db/schema.ts";
import {
  addressTaken,
  newEmailInput,
  cancelEmailChange as dropChange,
  findEmailChangeByToken,
  getPendingEmailChange,
  hasGoogleSignIn,
  matchRecordToSignIn,
  queueChangedEmail,
  resendEmailChange as sendAgain,
  startEmailChange,
} from "../email-change.ts";
import { isOn } from "../features/check.ts";
import { SIGN_IN_PROVIDER } from "../google/sign-in.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import {
  apartSince,
  ownEmailHeld,
  givesPermissions,
} from "../members/sign-in-guard.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { giveTryBack, takeTry } from "../rate-limit.ts";
import { endSessions } from "../sessions.ts";
import { lockMembers } from "../members/lock.ts";
import { countOfficerWork } from "../officer-limits.ts";
import { ownPassword, takeNewEmailLink } from "../sign-in-limits.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";

// A member changing the email they sign in with, from Settings › Account.
// Officers change it for a member with changeMemberEmail (actions/members.ts).

/**
 * The member and their account, holding the member's row. Everything that
 * starts, sends again, confirms or drops a change of sign-in email takes what
 * it needs in this order, so two at once take turns: the member's row, their
 * account, the officer's count, the member's count of links, then the waiting
 * change.
 */
async function memberWithAccount(
  tx: Database,
  memberId: string,
  { lock = false } = {},
) {
  await lockMembers(tx, [memberId], "no key update");
  const query = tx
    .select({
      ...memberNameColumns,
      accountId: accounts.id,
      email: accounts.email,
      recordEmail: members.email,
      twoStepResetAt: accounts.twoStepResetAt,
    })
    .from(members)
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(eq(members.id, memberId));
  const [row] = await (lock ? query.for("update", { of: accounts }) : query);
  if (!row) throw new NotFound("That member");
  return row;
}

/**
 * Emails a link to the new address; the sign-in email changes once it's
 * opened. Asks for the password, so a session left open on a shared computer
 * can't move the account. Refused while Google sign-in is connected, since a
 * connected Google account must use the sign-in email, and for a day after
 * someone else reset their two-step sign-in. The address they already sign in
 * with needs no link: it only puts a record that differs right.
 */
const request = defineAction({
  name: "account.request-email-change",
  input: z.object({
    email: newEmailInput,
    password: z.string().min(1, "That's not your password.").max(128),
  }),
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    const member = await memberWithAccount(tx, actor.memberId);
    if (await hasGoogleSignIn(tx, member.accountId)) {
      throw new InvalidInput(
        "email",
        "To change it, disconnect Google sign-in first.",
      );
    }
    const same = input.email.toLowerCase() === member.email.toLowerCase();
    if (
      same &&
      member.recordEmail?.toLowerCase() === input.email.toLowerCase()
    ) {
      throw new InvalidInput("email", "That's already your email.");
    }
    const held = !same && (await ownEmailHeld(tx, member.twoStepResetAt));
    if (held) throw new InvalidInput("email", held);
    if (await addressTaken(tx, input.email, member.id)) {
      throw new InvalidInput("email", "Another HQ account uses that address.");
    }
    const [credential] = await tx
      .select({ hash: signInMethods.password })
      .from(signInMethods)
      .where(
        and(
          eq(signInMethods.userId, member.accountId),
          eq(signInMethods.providerId, "credential"),
        ),
      );
    const { password } = await createAuth(tx).$context;
    if (
      !credential?.hash ||
      !(await password.verify({
        hash: credential.hash,
        password: input.password,
      }))
    ) {
      throw new InvalidInput("password", "That's not your password.");
    }
    if (same) await matchRecordToSignIn(tx, member.id, member.email);
    else {
      const tooMany = await takeNewEmailLink(tx, member.id);
      if (tooMany) throw new InvalidInput("email", tooMany);
      await startEmailChange(tx, {
        memberId: member.id,
        email: input.email,
        byMemberId: actor.memberId,
      });
    }
    return {
      id: member.id,
      name: memberName(member),
      email: input.email,
      waiting: !same,
    };
  },
  // The member's name only, never the addresses.
  audit: (_input, member) => ({
    summary: member.waiting
      ? "Asked to change their sign-in email"
      : "Changed their contact email to the one they sign in with",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});

/** `request`, with the limit on wrong passwords every screen asking shares. */
export const requestEmailChange: typeof request = async (db, actor, input) => {
  const [member] = actor
    ? await db
        .select({ accountId: members.accountId })
        .from(members)
        .where(eq(members.id, actor.memberId))
    : [];
  if (!member?.accountId) return request(db, actor, input);
  // Counted before the password is checked, and outside the action's
  // transaction, which a refusal undoes. Given back when it wasn't wrong.
  const limit = ownPassword(member.accountId);
  if (!(await takeTry(db, limit.key, limit))) {
    return {
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        password: ["Too many tries. Try again in a few minutes."],
      },
    };
  }
  const result = await request(db, actor, input);
  const wrong =
    !result.ok &&
    result.error === "invalid-input" &&
    result.fieldErrors.password;
  if (!wrong) await giveTryBack(db, limit.key);
  return result;
};

const waitingInput = z.object({ memberId: z.uuid() });

/** An officer's resend or cancel sits behind the same switch as their change. */
async function officerSwitchOn(tx: Database, actor: string, memberId: string) {
  if (actor === memberId) return;
  if (!(await isOn(tx, "force-password-reset", await loadAccess(tx, actor)))) {
    throw new NotFound("That member");
  }
}

/**
 * Whether an officer's change is still theirs to make when its link is sent
 * again or opened: they're a member who may change sign-in emails, and the member isn't someone
 * who can change permissions.
 */
async function stillTheirs(tx: Database, officerId: string, memberId: string) {
  const [officer] = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, officerId), isNull(members.removedAt)));
  return (
    officer !== undefined &&
    can(await loadAccess(tx, officerId), "force-a-password-reset") &&
    !(await givesPermissions(tx, memberId))
  );
}

/**
 * Sends the waiting change's link again; the one sent before stops working. An
 * officer who sends one an officer asked for takes it on as theirs. One the
 * member asked for stays the member's.
 */
export const resendEmailChange = defineAction({
  name: "account.resend-email-change",
  input: waitingInput,
  permission: "force-a-password-reset",
  orOwnRecord: (input) => input.memberId,
  run: async ({ tx, actor, input }) => {
    await officerSwitchOn(tx, actor.memberId, input.memberId);
    const member = await memberWithAccount(tx, input.memberId);
    if (actor.memberId !== input.memberId) {
      await countOfficerWork(tx, "sign-in-emails", actor.memberId);
    }
    const tooMany = await takeNewEmailLink(tx, input.memberId);
    if (tooMany) throw new InvalidInput("", tooMany);
    const waiting = await getPendingEmailChange(tx, input.memberId, {
      lock: true,
    });
    if (!waiting) throw new NotFound("That change");
    const own = waiting.requestedByMemberId === input.memberId;
    const by =
      own || actor.memberId === input.memberId
        ? waiting.requestedByMemberId
        : actor.memberId;
    if (!own && !(await stillTheirs(tx, by, input.memberId))) {
      throw new NotFound("That change");
    }
    await sendAgain(tx, input.memberId, waiting, by);
    return { id: member.id, name: memberName(member), email: waiting.email };
  },
  audit: (_input, member) => ({
    summary: "Sent a sign-in email change's link again",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});

/** Drops the waiting change; its link stops working. */
export const cancelEmailChange = defineAction({
  name: "account.cancel-email-change",
  input: waitingInput,
  permission: "force-a-password-reset",
  orOwnRecord: (input) => input.memberId,
  run: async ({ tx, actor, input }) => {
    await officerSwitchOn(tx, actor.memberId, input.memberId);
    const member = await memberWithAccount(tx, input.memberId);
    const dropped = await dropChange(tx, input.memberId);
    return { id: member.id, name: memberName(member), dropped };
  },
  audit: (_input, member) =>
    member.dropped
      ? {
          summary: "Cancelled a sign-in email change",
          recordType: "member",
          recordId: member.id,
          recordName: member.name,
        }
      : null,
});

/**
 * Opening the link: the new address becomes the member's sign-in and contact
 * email, and HQ tells the old one. A connected Google account must use the
 * sign-in email, so Google sign-in is disconnected. A member left without a
 * password then gets a one-time token for Better Auth's set-a-new-password
 * page, so they can still sign in. Links to set a password sent before and
 * sign-ins waiting for a code stop working, and every session ends but that of the browser that opened it.
 */
const confirm = defineAction({
  name: "account.confirm-email-change",
  input: z.object({
    token: z.string().min(1).max(200),
    /** The session the link was opened in, and its push address. */
    sessionId: z.string().optional(),
    device: z.string().max(2000).nullish(),
  }),
  // The link is the proof: whoever opens it is acting as its member.
  permission: "any-member",
  run: async ({ tx, actor, input }) => {
    // The account first, as a two-step reset locks it, so the two take turns.
    const member = await memberWithAccount(tx, actor.memberId, { lock: true });
    const pending = await findEmailChangeByToken(tx, input.token);
    if (pending?.memberId !== actor.memberId) throw new NotFound("That link");
    await dropChange(tx, member.id);
    // ponytail: another account took the address while the link waited; the
    // link just stops working, with the expired link's message.
    if (await addressTaken(tx, pending.email, member.id)) {
      throw new NotFound("That link");
    }
    const byOfficer = pending.requestedByMemberId !== member.id;
    if (
      byOfficer &&
      !(await stillTheirs(tx, pending.requestedByMemberId, member.id))
    ) {
      throw new NotFound("That link");
    }
    const [changed] = await tx
      .update(accounts)
      .set({
        email: pending.email,
        emailVerified: true,
        updatedAt: now(),
        ...(byOfficer && { emailChangedByOfficerAt: now() }),
      })
      .where(
        and(
          eq(accounts.id, member.accountId),
          or(
            isNull(accounts.twoStepResetAt),
            lte(accounts.twoStepResetAt, apartSince()),
          ),
        ),
      )
      .returning({ id: accounts.id });
    if (!changed) throw new NotFound("That link");
    await tx
      .update(members)
      .set({
        email: pending.email,
        emailBouncedAt: null,
        emailWorkingSince: null,
      })
      .where(eq(members.id, member.id));
    await tx
      .delete(verifications)
      .where(
        and(
          eq(verifications.value, member.accountId),
          or(
            like(verifications.identifier, "reset-password:%"),
            like(verifications.identifier, "2fa-%"),
          ),
        ),
      );
    await endSessions(tx, member.accountId, {
      sessionId: input.sessionId,
      device: input.device,
    });
    const googleDisconnected =
      (
        await tx
          .delete(signInMethods)
          .where(
            and(
              eq(signInMethods.userId, member.accountId),
              eq(signInMethods.providerId, SIGN_IN_PROVIDER),
            ),
          )
          .returning({ id: signInMethods.id })
      ).length > 0;
    let setPasswordToken: string | null = null;
    if (googleDisconnected) {
      const [credential] = await tx
        .select({ hash: signInMethods.password })
        .from(signInMethods)
        .where(
          and(
            eq(signInMethods.userId, member.accountId),
            eq(signInMethods.providerId, "credential"),
          ),
        );
      if (!credential?.hash) {
        // Better Auth's own reset token, so its reset endpoint sets the password.
        setPasswordToken = randomBytes(18).toString("base64url");
        await tx.insert(verifications).values({
          id: crypto.randomUUID(),
          identifier: `reset-password:${setPasswordToken}`,
          value: member.accountId,
          expiresAt: new Date(now().getTime() + RESET_LINK_SECONDS * 1000),
        });
      }
    }
    await queueChangedEmail(tx, {
      memberId: member.id,
      oldEmail: member.email,
      newEmail: pending.email,
    });
    return {
      id: member.id,
      name: memberName(member),
      email: pending.email,
      byOfficer,
      googleDisconnected,
      setPasswordToken,
    };
  },
  audit: (_input, member) => ({
    summary: "Confirmed a new sign-in email",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});

/** Opens a link: the change, or "expired" for a link that's unknown, used, replaced or past its 7 days. */
export async function confirmEmailChange(
  db: Database,
  token: string,
  here: { sessionId?: string; device?: string | null } = {},
) {
  const pending = await findEmailChangeByToken(db, token);
  const result = pending
    ? await confirm(db, { memberId: pending.memberId }, { token, ...here })
    : null;
  if (!result?.ok) return { ok: false, error: "expired" } as const;
  const { email, byOfficer, googleDisconnected, setPasswordToken } =
    result.data;
  return {
    ok: true,
    data: { email, byOfficer, googleDisconnected, setPasswordToken },
  } as const;
}
