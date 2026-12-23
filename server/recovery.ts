import { randomBytes } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { createAccount } from "./accounts.ts";
import { recordAudit } from "./audit-record.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accounts,
  signInMethods,
  twoFactors,
  verifications,
} from "./db/schema.ts";
import { endSessions } from "./sessions.ts";
import { forgetWrongPasswords } from "./sign-in-limits.ts";

// The recovery command (scripts/recover.ts): creates or resets
// the system admin login when nobody can get in. Either way the login has a
// new password and must set up two-step sign-in at its next sign-in.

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
