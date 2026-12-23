import { randomBytes } from "node:crypto";
import { and, eq, isNull, like } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { createAccount } from "./accounts.ts";
import { lockLastAdminCheck } from "./actions/define.ts";
import { recordAudit } from "./audit-record.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accounts,
  admins,
  invitations,
  members,
  signInMethods,
  twoFactors,
  verifications,
} from "./db/schema.ts";
import { invitationLink, newLink } from "./invitations.ts";
import { memberName, memberNameColumns } from "./members/name.ts";
import { endSessions } from "./sessions.ts";
import { forgetWrongPasswords } from "./sign-in-limits.ts";

// The recovery command (scripts/recover.ts): creates or resets
// the system admin login when nobody can get in. Either way the login has a
// new password and must set up two-step sign-in at its next sign-in.
//
// It also adds a new chapter's first member, as an admin. That login isn't a
// member, and only a member can add, invite or import one. The command gives
// the link itself, since HQ can't send email until an admin has connected it.

/** A refusal for the person running the command. Nothing was changed. */
export class RecoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecoveryError";
  }
}

const NAME = "System admin";

export async function recoverSystemAdmin(
  db: Database,
  options: { email?: string; reset?: boolean },
): Promise<{
  accountId: string;
  email: string;
  password: string;
  created: boolean;
}> {
  // Shown once by the command and never stored: only its hash is saved.
  const password = randomBytes(18).toString("base64url");

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: accounts.id, email: accounts.email })
      .from(accounts)
      .where(eq(accounts.isSystemAdmin, true));
    const at = now();

    if (options.reset) {
      if (options.email !== undefined) {
        throw new RecoveryError(
          "A reset keeps the login's email. Run it again without --email.",
        );
      }
      if (!existing) {
        throw new RecoveryError(
          "There's no system admin login to reset. Run it without --reset to create one.",
        );
      }
      const { id } = existing;
      // A new password, two-step sign-in to set up again, and everyone using
      // the old login signed out, including anyone holding a reset link.
      await tx
        .delete(signInMethods)
        .where(
          and(
            eq(signInMethods.userId, id),
            eq(signInMethods.providerId, "credential"),
          ),
        );
      await tx.insert(signInMethods).values({
        id: crypto.randomUUID(),
        accountId: id,
        providerId: "credential",
        userId: id,
        password: await hashPassword(password),
        createdAt: at,
        updatedAt: at,
      });
      await tx.delete(twoFactors).where(eq(twoFactors.userId, id));
      await endSessions(tx, id);
      await forgetWrongPasswords(tx, existing.email);
      await tx
        .delete(verifications)
        .where(
          and(
            like(verifications.identifier, "reset-password:%"),
            eq(verifications.value, id),
          ),
        );
      await tx
        .update(accounts)
        .set({ twoFactorEnabled: false, updatedAt: at })
        .where(eq(accounts.id, id));
      await recordAudit(
        tx,
        "developer",
        {
          action: "system-admin.reset",
          summary:
            "The recovery command reset the system admin login's password and two-step sign-in",
          recordType: "account",
          recordId: id,
          recordName: NAME,
        },
        at,
      );
      return { accountId: id, email: existing.email, password, created: false };
    }

    if (existing) {
      throw new RecoveryError(
        "A system admin login already exists. Run it with --reset to reset its password and two-step sign-in.",
      );
    }
    const email = z.email().safeParse(options.email?.trim());
    if (!email.success) {
      throw new RecoveryError(
        "Give the system admin login's email with --email <address>.",
      );
    }
    const [taken] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.email, email.data.toLowerCase()));
    if (taken) {
      // The system admin login is separate from chapter accounts.
      throw new RecoveryError(
        "A chapter account already uses that email. Use an email of its own.",
      );
    }
    const { id } = await createAccount(tx, {
      email: email.data,
      password,
      name: NAME,
    });
    await tx
      .update(accounts)
      .set({ isSystemAdmin: true })
      .where(eq(accounts.id, id));
    await recordAudit(
      tx,
      "developer",
      {
        action: "system-admin.create",
        summary: "The recovery command created the system admin login",
        recordType: "account",
        recordId: id,
        recordName: NAME,
      },
      at,
    );
    return {
      accountId: id,
      email: email.data.toLowerCase(),
      password,
      created: true,
    };
  });
}

export type FirstMember = {
  memberId: string;
  name: string;
  email: string;
  /** Where they set their password. It works once. */
  link: string;
  expiresAt: Date;
};

const personName = (what: string, option: string) =>
  z
    .string(`Give their ${what} name with ${option}.`)
    .trim()
    .min(1, `Give their ${what} name with ${option}.`)
    .max(50, `Keep their ${what} name to 50 characters or fewer.`);

const person = z.object({
  firstName: personName("first", "--first-name"),
  lastName: personName("last", "--last-name"),
  email: z
    .string("Give their email with --email <address>.")
    .trim()
    .max(254, "Give their email with --email <address>.")
    .pipe(z.email("Give their email with --email <address>.")),
});

/**
 * Adds the chapter's first member, as an admin, with a link to set their
 * password. Only while HQ has never had a member. It gives them no status,
 * since the chapter has no terms or statuses yet: they add those themselves.
 */
export async function addFirstMember(
  db: Database,
  input: { firstName?: string; lastName?: string; email?: string },
): Promise<FirstMember> {
  const parsed = person.safeParse(input);
  if (!parsed.success) throw new RecoveryError(parsed.error.issues[0]!.message);
  const { firstName, lastName, email } = parsed.data;

  return db.transaction(async (tx) => {
    // One run at a time: the second looks for members once the first is done.
    await lockLastAdminCheck(tx);
    // Someone removed or deleted keeps their record, so they count too.
    const [anyone] = await tx.select({ id: members.id }).from(members).limit(1);
    if (anyone) {
      throw new RecoveryError(
        "HQ already has a member, so this isn't its first. An admin adds the others in HQ.",
      );
    }
    const [taken] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.email, email.toLowerCase()));
    if (taken) {
      throw new RecoveryError(
        "The system admin login uses that email. Give the member's own.",
      );
    }
    const [member] = await tx
      .insert(members)
      .values({ firstName, lastName, email })
      .returning({ id: members.id, ...memberNameColumns });
    await tx.insert(admins).values({ memberId: member!.id });
    const { token, columns } = newLink(null);
    await tx.insert(invitations).values({ memberId: member!.id, ...columns });
    const name = memberName(member!);
    await recordAudit(tx, "developer", {
      action: "members.add-first",
      summary: "The recovery command added the first member, as an admin",
      recordType: "member",
      recordId: member!.id,
      recordName: name,
    });
    return {
      memberId: member!.id,
      name,
      email,
      link: invitationLink(token),
      expiresAt: columns.expiresAt,
    };
  });
}

/**
 * A new link for the first member, when theirs was lost or ran out. Only while
 * they're the only member and haven't used it: after that, they can sign in.
 */
export async function renewFirstMemberLink(db: Database): Promise<FirstMember> {
  return db.transaction(async (tx) => {
    await lockLastAdminCheck(tx);
    const [member, another] = await tx
      .select({
        ...memberNameColumns,
        id: members.id,
        email: members.email,
        accountId: members.accountId,
        removedAt: members.removedAt,
      })
      .from(members)
      .limit(2);
    if (!member) {
      throw new RecoveryError(
        "HQ has no members yet. Run it without --new-link to add the first.",
      );
    }
    const { token, columns } = newLink(null);
    const [renewed] =
      another || member.accountId || member.removedAt || !member.email
        ? []
        : await tx
            .update(invitations)
            .set(columns)
            .where(
              and(
                eq(invitations.memberId, member.id),
                isNull(invitations.invitedByMemberId),
                isNull(invitations.acceptedAt),
              ),
            )
            .returning({ id: invitations.id });
    if (!renewed) {
      throw new RecoveryError(
        "A new link is only for the first member, before they've joined and while there's nobody else.",
      );
    }
    const name = memberName(member);
    await recordAudit(tx, "developer", {
      action: "members.renew-first-link",
      summary: "The recovery command gave the first member a new link",
      recordType: "member",
      recordId: member.id,
      recordName: name,
    });
    return {
      memberId: member.id,
      name,
      email: member.email!,
      link: invitationLink(token),
      expiresAt: columns.expiresAt,
    };
  });
}
