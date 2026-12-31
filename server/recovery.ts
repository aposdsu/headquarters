import { randomBytes } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { lockLastAdminCheck } from "./actions/define.ts";
import { recordAudit } from "./audit-record.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accounts,
  admins,
  invitations,
  members,
  systemAdmins,
  systemAdminSignInMethods,
} from "./db/schema.ts";
import { invitationLink, newLink } from "./invitations.ts";
import { systemAdminName } from "../lib/system-admin-name.ts";
import {
  queueSystemAdminSignInEmail,
  tellOtherSystemAdmins,
} from "./email/system-admin-sign-in.ts";
import { memberName, memberNameColumns } from "./members/name.ts";
import { clearSignIn } from "./system-admins.ts";

// The recovery command (scripts/recover.ts): creates the first system admin,
// or resets one, when nobody can get in. Either way it has a new password and
// must set up two-step sign-in at its next sign-in.
//
// It also adds a new chapter's first member, as an admin. A system admin isn't
// a member, and only a member can add, invite or import one. The command gives
// the link itself, since HQ can't send email until an admin has connected it.

/** A refusal for the person running the command. Nothing was changed. */
export class RecoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecoveryError";
  }
}

/**
 * Makes the first system admin, or resets the one named, when nobody can get
 * in. Either way it has a new one-time password, shown once, and sets up
 * two-step sign-in at its next sign-in. With system admins already there, the
 * others are added from the System admins page. A member with the same email
 * is never touched: the two are separate logins.
 */
export async function recoverSystemAdmin(
  db: Database,
  options: { email?: string; reset?: boolean },
): Promise<{
  systemAdminId: string;
  email: string;
  password: string;
  created: boolean;
}> {
  // Shown once by the command and never stored: only its hash is saved.
  const password = randomBytes(18).toString("base64url");
  const typed = options.email?.trim().toLowerCase();

  return db.transaction(async (tx) => {
    // The page's changes take the same turn, so none lands halfway through.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('last-system-admin'))`,
    );
    const existing = await tx
      .select({
        id: systemAdmins.id,
        email: systemAdmins.email,
        firstName: systemAdmins.firstName,
        lastName: systemAdmins.lastName,
        setUp: systemAdmins.twoFactorEnabled,
      })
      .from(systemAdmins);
    const at = now();

    if (options.reset) {
      if (!existing.length) {
        throw new RecoveryError(
          "There's no system admin to reset. Run it without --reset, with --email <address>, to create the first one.",
        );
      }
      const named = typed
        ? existing.find((a) => a.email.toLowerCase() === typed)
        : existing.length === 1
          ? existing[0]
          : undefined;
      if (!named) {
        throw new RecoveryError(
          typed
            ? "No system admin has that email. Check it, or run it with --reset --email <address> for one that does."
            : "There's more than one system admin. Name the one to reset with --email <address>.",
        );
      }
      // A new password, two-step sign-in to set up again, any setup link
      // ended, and everyone using the old login signed out.
      await clearSignIn(tx, named.id, named.email);
      await tx
        .update(systemAdmins)
        .set({ setupLinkHash: null, setupLinkExpiresAt: null, updatedAt: at })
        .where(eq(systemAdmins.id, named.id));
      await setPassword(tx, named.id, password, at);
      // Nobody did it from the app, so the emails say it was done on the
      // servers: the system admin reset hears it if they had a sign-in, and
      // every other one hears who was reset.
      if (named.setUp) {
        await queueSystemAdminSignInEmail(tx, {
          news: "reset",
          firstName: named.firstName,
          by: null,
          to: named.email,
        });
      }
      await tellOtherSystemAdmins(tx, {
        news: "reset-other",
        about: systemAdminName(named),
        by: null,
        except: [named.id],
      });
      await recordAudit(
        tx,
        "developer",
        {
          action: "system-admin.reset",
          summary:
            "The recovery command reset a system admin's password and two-step sign-in",
          recordType: "system-admin",
          recordId: named.id,
          recordName: named.email,
          change: { field: "Password and two-step sign-in", withheld: true },
        },
        at,
      );
      return {
        systemAdminId: named.id,
        email: named.email,
        password,
        created: false,
      };
    }

    if (existing.length) {
      throw new RecoveryError(
        "System admins already exist. Add one from the System admins page, or reset one with --reset --email <address>.",
      );
    }
    const email = z.email().safeParse(typed);
    if (!email.success) {
      throw new RecoveryError(
        "Give the first system admin's email with --email <address>.",
      );
    }
    const id = crypto.randomUUID();
    await tx.insert(systemAdmins).values({
      id,
      name: email.data,
      email: email.data,
      createdAt: at,
      updatedAt: at,
    });
    await setPassword(tx, id, password, at);
    await recordAudit(
      tx,
      "developer",
      {
        action: "system-admin.create",
        summary: "The recovery command created the first system admin",
        recordType: "system-admin",
        recordId: id,
        recordName: email.data,
      },
      at,
    );
    return { systemAdminId: id, email: email.data, password, created: true };
  });
}

async function setPassword(
  tx: Database,
  id: string,
  password: string,
  at: Date,
) {
  await tx.insert(systemAdminSignInMethods).values({
    id: crypto.randomUUID(),
    accountId: id,
    providerId: "credential",
    userId: id,
    password: await hashPassword(password),
    createdAt: at,
    updatedAt: at,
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
        "The app already has a member, so this isn't its first. An admin adds the others in the app.",
      );
    }
    const [taken] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.email, email.toLowerCase()));
    if (taken) {
      throw new RecoveryError(
        "A member's sign-in with that email is left in the database with no member. Give another email, or delete that row from the user table first.",
      );
    }
    const [member] = await tx
      .insert(members)
      .values({ firstName, lastName, email })
      .returning(memberNameColumns);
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
        email: members.email,
        accountId: members.accountId,
        removedAt: members.removedAt,
      })
      .from(members)
      .limit(2);
    if (!member) {
      throw new RecoveryError(
        "The app has no members yet. Run it without --new-link to add the first.",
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
      change: { field: "Setup link", withheld: true },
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
