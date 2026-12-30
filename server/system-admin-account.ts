import { and, eq, gt, like, ne } from "drizzle-orm";
import {
  generateRandomString,
  hashPassword,
  symmetricDecrypt,
  symmetricEncrypt,
  verifyPassword,
} from "better-auth/crypto";
import { staticAppName } from "../lib/reading-page.ts";
import { systemAdminName } from "../lib/system-admin-name.ts";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../lib/new-password.ts";
import { recordAudit } from "./audit-record.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  systemAdmins,
  systemAdminSessions,
  systemAdminSignInMethods,
  systemAdminTwoFactors,
  systemAdminVerifications,
} from "./db/schema.ts";
import { queueSystemAdminSignInEmail } from "./email/system-admin-sign-in.ts";
import { transactionThenDeliver } from "./jobs/outbox.ts";
import { giveTriesBack, LONGEST_SECONDS, takeTries } from "./rate-limit.ts";
import {
  ownPassword,
  passwordChange,
  systemAdminPasswordTries,
} from "./sign-in-limits.ts";
import { getSystemAuth } from "./system-auth.ts";
import { checkTotp, totpUri } from "./totp.ts";
import { newBackupCodes } from "./two-step-auth.ts";

// A system admin's own sign-in, from Your account: changing their
// password, setting two-step sign-in up again and making new backup codes.
// And "Confirm your identity": a code from their authenticator app, or a backup
// code, before they change another system admin's sign-in. Never the
// password, which could be mistaken for one being set for the other person.
//
// Wrong passwords count toward the sign-in page's limits, and wrong codes
// toward its lock: after 10 in a row every code is refused for 15 minutes.

/** The signed-in system admin, and the browser's session they're using. */
export type Acting = { id: string; sessionId: string };

/** The key Better Auth seals authenticator keys and backup codes with. */
export type SealKey = Parameters<typeof symmetricDecrypt>[0]["key"];

/** The system admins' Better Auth's key. */
export const systemSealKey = async (): Promise<SealKey> =>
  (await getSystemAuth().$context).secretConfig;

/** How long Confirm your identity lasts. */
export const CONFIRMED_MINUTES = 15;
/** Wrong codes in a row before every code is refused, as at sign-in. */
const LOCK_AFTER = 10;
const LOCK_MINUTES = 15;
/** How long a new authenticator app has for its first code. */
const NEW_APP_MINUTES = 10;
/** Wrong codes from a new authenticator app before starting again. */
const NEW_APP_TRIES = 5;

const minutes = (n: number) => n * 60 * 1000;

export type CodeKind = "app" | "backup";
export type CodeAnswer = "right" | "wrong" | "too-many";

async function sealed(key: SealKey, data: string) {
  return symmetricEncrypt({ key, data });
}

async function opened(key: SealKey, data: string) {
  return symmetricDecrypt({ key, data });
}

/**
 * Checks a code of their own two-step sign-in: the authenticator app's, or a
 * backup code, which then stops working. Wrong ones count toward the same
 * lock as at sign-in, so asking here gives no extra guesses.
 */
export async function checkOwnCode(
  db: Database,
  adminId: string,
  typed: { code: string; kind: CodeKind },
  key: SealKey,
): Promise<CodeAnswer> {
  const code = typed.code.trim();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(systemAdminTwoFactors)
      .where(eq(systemAdminTwoFactors.userId, adminId))
      .for("update");
    if (!row?.verified) return "wrong";
    const at = now();
    if (row.lockedUntil && row.lockedUntil > at) return "too-many";
    const failed = row.lockedUntil ? 0 : row.failedVerificationCount;

    let right = false;
    if (typed.kind === "app") {
      right = checkTotp(await opened(key, row.secret), code);
    } else {
      const codes = JSON.parse(await opened(key, row.backupCodes)) as string[];
      if (code && codes.includes(code)) {
        right = true;
        await tx
          .update(systemAdminTwoFactors)
          .set({
            backupCodes: await sealed(
              key,
              JSON.stringify(codes.filter((c) => c !== code)),
            ),
          })
          .where(eq(systemAdminTwoFactors.id, row.id));
      }
    }

    if (right) {
      await tx
        .update(systemAdminTwoFactors)
        .set({ failedVerificationCount: 0, lockedUntil: null })
        .where(eq(systemAdminTwoFactors.id, row.id));
      return "right";
    }
    const count = failed + 1;
    const locked = count >= LOCK_AFTER;
    await tx
      .update(systemAdminTwoFactors)
      .set({
        failedVerificationCount: count,
        lockedUntil: locked
          ? new Date(at.getTime() + minutes(LOCK_MINUTES))
          : null,
      })
      .where(eq(systemAdminTwoFactors.id, row.id));
    return locked ? "too-many" : "wrong";
  });
}

const confirmedKey = (sessionId: string) => `confirmed-it-is-you-${sessionId}`;

/** Until when this browser's session skips Confirm your identity, or null. */
export async function confirmedUntil(
  db: Database,
  by: Acting,
): Promise<Date | null> {
  const [row] = await db
    .select({ expiresAt: systemAdminVerifications.expiresAt })
    .from(systemAdminVerifications)
    .where(
      and(
        eq(systemAdminVerifications.identifier, confirmedKey(by.sessionId)),
        eq(systemAdminVerifications.value, by.id),
        gt(systemAdminVerifications.expiresAt, now()),
      ),
    );
  return row?.expiresAt ?? null;
}

export type ConfirmAnswer =
  | { ok: true; until: Date }
  | { ok: false; error: "wrong" | "too-many" | "signed-out" };

/**
 * Confirm your identity: a right code lets this session change another system
 * admin's sign-in for the next 15 minutes. Only this session: one signed in
 * somewhere else is asked again.
 */
export async function confirmItsYou(
  db: Database,
  by: Acting,
  typed: { code: string; kind: CodeKind },
  key: SealKey,
): Promise<ConfirmAnswer> {
  const [session] = await db
    .select({ id: systemAdminSessions.id })
    .from(systemAdminSessions)
    .where(
      and(
        eq(systemAdminSessions.id, by.sessionId),
        eq(systemAdminSessions.userId, by.id),
      ),
    );
  if (!session) return { ok: false, error: "signed-out" };
  const answer = await checkOwnCode(db, by.id, typed, key);
  if (answer !== "right") return { ok: false, error: answer };
  const at = now();
  const until = new Date(at.getTime() + minutes(CONFIRMED_MINUTES));
  const identifier = confirmedKey(by.sessionId);
  await db.transaction(async (tx) => {
    await tx
      .delete(systemAdminVerifications)
      .where(eq(systemAdminVerifications.identifier, identifier));
    await tx.insert(systemAdminVerifications).values({
      id: crypto.randomUUID(),
      identifier,
      value: by.id,
      expiresAt: until,
      createdAt: at,
      updatedAt: at,
    });
  });
  return { ok: true, until };
}

type Them = { email: string; firstName: string | null; name: string };

async function them(tx: Database, id: string): Promise<Them | null> {
  const [row] = await tx
    .select({
      email: systemAdmins.email,
      firstName: systemAdmins.firstName,
      lastName: systemAdmins.lastName,
    })
    .from(systemAdmins)
    .where(eq(systemAdmins.id, id));
  return row
    ? { email: row.email, firstName: row.firstName, name: systemAdminName(row) }
    : null;
}

async function passwordHash(tx: Database, id: string) {
  const [row] = await tx
    .select({
      id: systemAdminSignInMethods.id,
      hash: systemAdminSignInMethods.password,
    })
    .from(systemAdminSignInMethods)
    .where(
      and(
        eq(systemAdminSignInMethods.userId, id),
        eq(systemAdminSignInMethods.providerId, "credential"),
      ),
    );
  return row?.hash ? { id: row.id, hash: row.hash } : null;
}

export type PasswordAnswer = "right" | "wrong" | "too-many";

/**
 * Checks their own password, counted toward their limit on wrong passwords
 * and the sign-in page's for their address. Given back when it was right.
 */
export async function tryOwnSystemPassword(
  db: Database,
  id: string,
  typed: string,
): Promise<PasswordAnswer> {
  const who = await them(db, id);
  if (!who) return "wrong";
  const limits = [ownPassword(id), systemAdminPasswordTries(who.email)];
  if (await takeTries(db, limits)) return "too-many";
  const saved = await passwordHash(db, id);
  if (!saved || !(await verifyPassword({ hash: saved.hash, password: typed })))
    return "wrong";
  await giveTriesBack(db, limits);
  return "right";
}

export type ChangePasswordAnswer =
  | { ok: true }
  | {
      ok: false;
      error:
        | "wrong-password"
        | "too-many"
        | "too-many-today"
        | "too-short"
        | "signed-out";
    };

/**
 * Changes their own password with the current one. Every other session of
 * theirs ends, this one stays, and they're emailed that it changed.
 */
export async function changeOwnSystemPassword(
  db: Database,
  by: Acting,
  input: { current: string; password: string },
): Promise<ChangePasswordAnswer> {
  const { password } = input;
  if (
    typeof password !== "string" ||
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    return { ok: false, error: "too-short" };
  }
  const checked = await tryOwnSystemPassword(db, by.id, String(input.current));
  if (checked === "too-many") return { ok: false, error: "too-many" };
  if (checked === "wrong") return { ok: false, error: "wrong-password" };
  const today = [passwordChange(by.id)];
  const refused = await takeTries(db, today);
  if (refused) {
    return {
      ok: false,
      error:
        refused.seconds === LONGEST_SECONDS ? "too-many-today" : "too-many",
    };
  }
  const hash = await hashPassword(password);
  const changed = await transactionThenDeliver(db, async (tx) => {
    const who = await them(tx, by.id);
    const saved = await passwordHash(tx, by.id);
    if (!who || !saved) return false;
    const at = now();
    await tx
      .update(systemAdminSignInMethods)
      .set({ password: hash, updatedAt: at })
      .where(eq(systemAdminSignInMethods.id, saved.id));
    await endOtherSessions(tx, by);
    await queueSystemAdminSignInEmail(tx, {
      news: "password",
      firstName: who.firstName,
      by: null,
      to: who.email,
    });
    await recordAudit(
      tx,
      { systemAdmin: who.name },
      {
        action: "system-admins.change-password",
        summary: "Changed their password",
        recordType: "system-admin",
        recordId: by.id,
        recordName: who.name,
      },
      at,
    );
    return true;
  });
  if (!changed) {
    await giveTriesBack(db, today);
    return { ok: false, error: "signed-out" };
  }
  return { ok: true };
}

/** Every session of theirs but this one, and any sign-in waiting for its code. */
async function endOtherSessions(tx: Database, by: Acting) {
  await tx
    .delete(systemAdminSessions)
    .where(
      and(
        eq(systemAdminSessions.userId, by.id),
        ne(systemAdminSessions.id, by.sessionId),
      ),
    );
  await tx
    .delete(systemAdminVerifications)
    .where(
      and(
        eq(systemAdminVerifications.value, by.id),
        like(systemAdminVerifications.identifier, "2fa-%"),
      ),
    );
}

const newAppKey = (id: string) => `system-two-step-again-${id}`;

export type StartAgainAnswer =
  | { ok: true; uri: string }
  | { ok: false; error: "wrong-password" | "too-many" | "signed-out" };

/**
 * Setting two-step sign-in up again, after their password: a new
 * authenticator key, kept aside until a code from it is checked. Their old
 * app and backup codes keep working until then.
 */
export async function startTwoStepAgain(
  db: Database,
  by: Acting,
  input: { password: string },
  key: SealKey,
): Promise<StartAgainAnswer> {
  const checked = await tryOwnSystemPassword(db, by.id, String(input.password));
  if (checked === "too-many") return { ok: false, error: "too-many" };
  if (checked === "wrong") return { ok: false, error: "wrong-password" };
  const who = await them(db, by.id);
  if (!who) return { ok: false, error: "signed-out" };
  const secret = generateRandomString(32);
  const at = now();
  const identifier = newAppKey(by.id);
  await db.transaction(async (tx) => {
    await tx
      .delete(systemAdminVerifications)
      .where(eq(systemAdminVerifications.identifier, identifier));
    await tx.insert(systemAdminVerifications).values({
      id: crypto.randomUUID(),
      identifier,
      value: JSON.stringify({ secret: await sealed(key, secret), tries: 0 }),
      expiresAt: new Date(at.getTime() + minutes(NEW_APP_MINUTES)),
      createdAt: at,
      updatedAt: at,
    });
  });
  return { ok: true, uri: totpUri(secret, staticAppName(), who.email) };
}

export type NewCodesAnswer =
  | { ok: true; codes: string[] }
  | {
      ok: false;
      error:
        "wrong-code" | "wrong-password" | "too-many" | "expired" | "signed-out";
    };

/**
 * Checks the new authenticator app's first code, then makes it the one that
 * works, with new backup codes. The old app and codes stop working, and
 * they're emailed that it happened.
 */
export async function finishTwoStepAgain(
  db: Database,
  by: Acting,
  input: { code: string },
  key: SealKey,
): Promise<NewCodesAnswer> {
  const identifier = newAppKey(by.id);
  return transactionThenDeliver(db, async (tx) => {
    const [pending] = await tx
      .select()
      .from(systemAdminVerifications)
      .where(eq(systemAdminVerifications.identifier, identifier))
      .for("update");
    if (!pending || pending.expiresAt <= now()) {
      return { ok: false, error: "expired" } as const;
    }
    const { secret: sealedSecret, tries } = JSON.parse(pending.value) as {
      secret: string;
      tries: number;
    };
    const secret = await opened(key, sealedSecret);
    if (!checkTotp(secret, String(input.code).trim())) {
      // Too many wrong codes for this key: start again from the password.
      if (tries + 1 >= NEW_APP_TRIES) {
        await tx
          .delete(systemAdminVerifications)
          .where(eq(systemAdminVerifications.id, pending.id));
        return { ok: false, error: "too-many" } as const;
      }
      await tx
        .update(systemAdminVerifications)
        .set({
          value: JSON.stringify({ secret: sealedSecret, tries: tries + 1 }),
        })
        .where(eq(systemAdminVerifications.id, pending.id));
      return { ok: false, error: "wrong-code" } as const;
    }
    const who = await them(tx, by.id);
    if (!who) return { ok: false, error: "signed-out" } as const;
    await tx
      .delete(systemAdminVerifications)
      .where(eq(systemAdminVerifications.id, pending.id));
    const codes = newBackupCodes();
    const at = now();
    const saved = await tx
      .update(systemAdminTwoFactors)
      .set({
        secret: sealedSecret,
        backupCodes: await sealed(key, JSON.stringify(codes)),
        verified: true,
        failedVerificationCount: 0,
        lockedUntil: null,
        setUpAt: at,
      })
      .where(eq(systemAdminTwoFactors.userId, by.id))
      .returning({ id: systemAdminTwoFactors.id });
    if (!saved.length) return { ok: false, error: "signed-out" } as const;
    await queueSystemAdminSignInEmail(tx, {
      news: "two-step",
      firstName: who.firstName,
      by: null,
      to: who.email,
    });
    await recordAudit(
      tx,
      { systemAdmin: who.name },
      {
        action: "system-admins.set-up-two-step-again",
        summary: "Set up two-step sign-in again",
        recordType: "system-admin",
        recordId: by.id,
        recordName: who.name,
      },
      at,
    );
    return { ok: true, codes } as const;
  });
}

/**
 * New backup codes, after their password and a code from their authenticator
 * app. The old codes stop working, and they're emailed that it happened.
 */
export async function makeNewBackupCodes(
  db: Database,
  by: Acting,
  input: { password: string; code: string },
  key: SealKey,
): Promise<NewCodesAnswer> {
  const checked = await tryOwnSystemPassword(db, by.id, String(input.password));
  if (checked === "too-many") return { ok: false, error: "too-many" };
  if (checked === "wrong") return { ok: false, error: "wrong-password" };
  const code = await checkOwnCode(
    db,
    by.id,
    { code: String(input.code), kind: "app" },
    key,
  );
  if (code === "too-many") return { ok: false, error: "too-many" };
  if (code === "wrong") return { ok: false, error: "wrong-code" };
  const codes = newBackupCodes();
  return transactionThenDeliver(db, async (tx) => {
    const who = await them(tx, by.id);
    if (!who) return { ok: false, error: "signed-out" } as const;
    const at = now();
    await tx
      .update(systemAdminTwoFactors)
      .set({ backupCodes: await sealed(key, JSON.stringify(codes)) })
      .where(eq(systemAdminTwoFactors.userId, by.id));
    await queueSystemAdminSignInEmail(tx, {
      news: "backup-codes",
      firstName: who.firstName,
      by: null,
      to: who.email,
    });
    await recordAudit(
      tx,
      { systemAdmin: who.name },
      {
        action: "system-admins.new-backup-codes",
        summary: "Made new backup codes",
        recordType: "system-admin",
        recordId: by.id,
        recordName: who.name,
      },
      at,
    );
    return { ok: true, codes } as const;
  });
}

export type OwnSignIn = {
  email: string;
  /** When the password was last set. */
  passwordChangedAt: Date | null;
  backupCodesLeft: number;
};

/** What Your account's Signing in box shows. */
export async function ownSignIn(
  db: Database,
  id: string,
  key: SealKey,
): Promise<OwnSignIn | null> {
  const who = await them(db, id);
  if (!who) return null;
  const [password] = await db
    .select({ at: systemAdminSignInMethods.updatedAt })
    .from(systemAdminSignInMethods)
    .where(
      and(
        eq(systemAdminSignInMethods.userId, id),
        eq(systemAdminSignInMethods.providerId, "credential"),
      ),
    );
  const [twoStep] = await db
    .select({ codes: systemAdminTwoFactors.backupCodes })
    .from(systemAdminTwoFactors)
    .where(eq(systemAdminTwoFactors.userId, id));
  const codes = twoStep
    ? (JSON.parse(await opened(key, twoStep.codes)) as string[])
    : [];
  return {
    email: who.email,
    passwordChangedAt: password?.at ?? null,
    backupCodesLeft: codes.length,
  };
}
