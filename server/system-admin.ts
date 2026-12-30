import { and, eq, like, ne } from "drizzle-orm";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
  isAPIError,
} from "better-auth/api";
import {
  hasName,
  systemAdminInitials,
  systemAdminName,
} from "../lib/system-admin-name.ts";
import type { Database } from "./db/index.ts";
import {
  systemAdmins,
  systemAdminSessions,
  systemAdminVerifications,
} from "./db/schema.ts";
import { getSystemAuth } from "./system-auth.ts";

// The system admins' own login: accounts apart from members', made by
// another system admin or the recovery command, signing in at /system/sign-in
// and always with two-step sign-in.

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/** What a browser may ask the system admins' Better Auth for: what their sign-in page uses. */
const OPEN_PATHS = new Set([
  "/sign-in/email",
  "/sign-out",
  "/get-session",
  "/two-factor/enable",
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
  "/request-password-reset",
  "/ok",
  "/error",
]);

/** The link's own address, and the form that sets the password with its token. */
const isResetPath = (path: string) =>
  path === "/reset-password" || path.startsWith("/reset-password/");

/** Better Auth's before hook for the system admins' login. */
export async function systemAdminRules(ctx: HookContext) {
  // HQ's own calls on the server may use the rest.
  if (ctx.request && !OPEN_PATHS.has(ctx.path) && !isResetPath(ctx.path)) {
    throw new APIError("NOT_FOUND");
  }
  const body = (ctx.body ?? {}) as Record<string, unknown>;

  if (ctx.path === "/two-factor/enable") {
    // Only an authenticator app: Better Auth would turn emailed codes on at
    // once, with no code checked, so a password alone would finish setup.
    if (body.method !== undefined && body.method !== "totp") {
      throw new APIError("BAD_REQUEST");
    }
    // Set up once, at the first sign-in (and after a reset). Starting it
    // again with only the password would replace the authenticator app.
    const session = await getSessionFromCtx(ctx);
    if (!session || session.user.twoFactorEnabled) {
      throw new APIError("NOT_FOUND");
    }
  }

  // Every sign-in asks for a code: no device is remembered.
  if (ctx.path.startsWith("/two-factor/") && body.trustDevice) {
    throw new APIError("BAD_REQUEST");
  }
}

export type SystemAdminVisit = {
  /**
   * A system admin with two-step sign-in done ("ready"), one still to set it
   * up ("setup"), or no system admin signed in on this browser.
   */
  status: "ready" | "setup" | "signed-out";
  /** The signed-in system admin's id and email. */
  id?: string;
  email?: string;
  /**
   * This browser's session: "Confirm your identity" lasts for it alone, and
   * changing the password keeps it while every other ends.
   */
  sessionId?: string;
  /**
   * How they're named: their first and last name, or their email until they
   * give one. Their changes are recorded under it.
   */
  name?: string;
  initials?: string;
  /** Whether they've given their name yet; they're asked once if not. */
  named?: boolean;
  /** The name as they gave it, for them to change. */
  firstName?: string | null;
  lastName?: string | null;
};

/**
 * Which system admin is signed in on this browser, if any. Only the system
 * admins' own session counts: a member's session, an admin's included, is
 * nobody here.
 */
export async function systemAdminVisit(
  headers: Headers,
  db: Database,
  auth: Pick<ReturnType<typeof getSystemAuth>, "api"> = getSystemAuth(),
): Promise<SystemAdminVisit> {
  const session = await auth.api.getSession({ headers });
  if (!session) return { status: "signed-out" };
  // Read again from its row: these are HQ's most powerful pages, and a reset
  // or a removal must stop them at once.
  const [admin] = await db
    .select({
      email: systemAdmins.email,
      firstName: systemAdmins.firstName,
      lastName: systemAdmins.lastName,
      twoFactorEnabled: systemAdmins.twoFactorEnabled,
    })
    .from(systemAdmins)
    .where(eq(systemAdmins.id, session.user.id));
  if (!admin) return { status: "signed-out" };
  return {
    status: admin.twoFactorEnabled ? "ready" : "setup",
    id: session.user.id,
    email: admin.email,
    sessionId: session.session.id,
    name: systemAdminName(admin),
    initials: systemAdminInitials(admin),
    named: hasName(admin),
    firstName: admin.firstName,
    lastName: admin.lastName,
  };
}

/**
 * Signs a system admin out everywhere, or everywhere but the browser holding
 * `keepToken`. A sign-in waiting for its code ends too, so it can't finish
 * afterwards.
 */
export async function endSystemAdminSessions(
  tx: Database,
  systemAdminId: string,
  keepToken?: string,
): Promise<void> {
  await tx
    .delete(systemAdminSessions)
    .where(
      and(
        eq(systemAdminSessions.userId, systemAdminId),
        keepToken ? ne(systemAdminSessions.token, keepToken) : undefined,
      ),
    );
  await tx
    .delete(systemAdminVerifications)
    .where(
      and(
        eq(systemAdminVerifications.value, systemAdminId),
        like(systemAdminVerifications.identifier, "2fa-%"),
      ),
    );
}

/**
 * The system admins' after hook, like members' endPasswordOnlySessions: once
 * two-step sign-in is set up, every other session the system admin has ends,
 * since each was started with only the password.
 */
export async function endSystemPasswordOnlySessions(
  db: Database,
  ctx: HookContext,
) {
  if (ctx.path !== "/two-factor/verify-totp") return;
  const made = ctx.context.newSession;
  if (!made || !ctx.context.session) return;
  // A wrong code can still renew the session, which looks like a new one.
  if (isAPIError(ctx.context.returned)) return;
  await endSystemAdminSessions(db, made.user.id, made.session.token);
}
