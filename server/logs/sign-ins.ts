import { isAPIError } from "better-auth/api";
import type { createAuthMiddleware } from "better-auth/api";
import { eq } from "drizzle-orm";
import { deviceName } from "../../lib/device.ts";
import type { Database } from "../db/index.ts";
import {
  systemAdmins,
  systemAdminVerifications,
  systemSignInLog,
} from "../db/schema.ts";
import { logError } from "../log.ts";

// A system admin's sign-ins, wrong passwords and codes, and lockouts, for
// Logs. Only the device is kept: never where from, the network address, or
// anything typed at a sign-in that failed.

export type SignInStatus =
  | "signed-in"
  | "wrong-password"
  | "wrong-code"
  | "locked-out";

const ACTIONS: Record<SignInStatus, string> = {
  "signed-in": "Signed in",
  "wrong-password": "Wrong password",
  "wrong-code": "Wrong code",
  "locked-out": "Locked out",
};

/**
 * Keeps one sign-in event. A failure to keep it is only logged: it must never
 * stop a system admin from signing in.
 */
export async function recordSignIn(
  db: Database,
  event: {
    status: SignInStatus;
    adminId: string | null;
    userAgent: string | null | undefined;
  },
): Promise<void> {
  try {
    await db.insert(systemSignInLog).values({
      status: event.status,
      systemAdminId: event.adminId,
      action: ACTIONS[event.status],
      device: deviceName(event.userAgent ?? ""),
    });
  } catch (error) {
    logError("Couldn't keep a sign-in in the logs", error);
  }
}

/** Who has the address typed at a sign-in, if anyone. The address itself isn't kept. */
export async function adminWithEmail(
  db: Database,
  email: string | undefined,
): Promise<string | null> {
  if (!email) return null;
  const [row] = await db
    .select({ id: systemAdmins.id })
    .from(systemAdmins)
    .where(eq(systemAdmins.email, email.trim().toLowerCase()));
  return row?.id ?? null;
}

type Hook = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * Who a sign-in step is for: the account of the address typed at the
 * password, or the one waiting for its code. Null when there's nobody.
 */
async function whoFor(db: Database, ctx: Hook): Promise<string | null> {
  const typed = (ctx.body as Record<string, unknown> | undefined)?.email;
  if (typeof typed === "string") return adminWithEmail(db, typed);
  if (!ctx.path.startsWith("/two-factor/")) return null;
  const waiting = await ctx.getSignedCookie(
    ctx.context.createAuthCookie("two_factor").name,
    ctx.context.secret,
  );
  if (!waiting) return null;
  const [row] = await db
    .select({ id: systemAdminVerifications.value })
    .from(systemAdminVerifications)
    .where(eq(systemAdminVerifications.identifier, waiting));
  return row?.id ?? null;
}

const STEPS = new Set([
  "/sign-in/email",
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
]);

/** Keeps what a system admin's sign-in step came to, from Better Auth's after hook. */
export async function recordSignInStep(db: Database, ctx: Hook) {
  if (!STEPS.has(ctx.path) || !ctx.request) return;
  const returned = ctx.context.returned;
  const userAgent = ctx.headers?.get("user-agent");
  if (isAPIError(returned)) {
    const code = ctx.path === "/sign-in/email" ? "wrong-password" : "wrong-code";
    // A request over the limit is a lockout, answered before this runs.
    await recordSignIn(db, {
      status: code,
      adminId: await whoFor(db, ctx),
      userAgent,
    });
    return;
  }
  // The password alone isn't a sign-in: the code that follows is.
  const made = ctx.context.newSession;
  if (ctx.path !== "/sign-in/email" && made) {
    await recordSignIn(db, {
      status: "signed-in",
      adminId: made.user.id,
      userAgent,
    });
  }
}

/** Runs a before hook's limit check, keeping a refusal for going over it as a lockout. */
export async function recordLockout(
  db: Database,
  ctx: Hook,
  check: () => Promise<void>,
) {
  try {
    await check();
  } catch (error) {
    if (isAPIError(error) && error.statusCode === 429 && STEPS.has(ctx.path)) {
      await recordSignIn(db, {
        status: "locked-out",
        adminId: await whoFor(db, ctx),
        userAgent: ctx.headers?.get("user-agent"),
      });
    }
    throw error;
  }
}
