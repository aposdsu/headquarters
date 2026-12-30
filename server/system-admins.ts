import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gt, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../lib/new-password.ts";
import {
  systemAdminInitials,
  systemAdminName,
} from "../lib/system-admin-name.ts";
import {
  Forbidden,
  InvalidInput,
  NotFound,
  type ActionResult,
} from "./actions/define.ts";
import { recordAudit } from "./audit-record.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  systemAdmins,
  systemAdminSignInMethods,
  systemAdminTwoFactors,
} from "./db/schema.ts";
import {
  queueSystemAdminSignInEmail,
  tellOtherSystemAdmins,
} from "./email/system-admin-sign-in.ts";
import { transactionThenDeliver } from "./jobs/outbox.ts";
import { appUrl } from "./jobs/qstash.ts";
import { forgetWrongPasswords } from "./sign-in-limits.ts";
import { endSystemAdminSessions } from "./system-admin.ts";

// Adding, resetting and removing system admins, from the System admins page.
// Each is done by a signed-in system admin, named in its audit entry by their
// name then (their email until they've given one). Nobody resets, removes or
// makes a new setup link for their own login: their own sign-in is in
// Settings, and there's always another system admin to remove them. (The
// System admins page asks Confirm your identity before each.) A new or reset system
// admin gets a link to give their name and set their own password, shown to
// whoever added them, so it works before HQ can send email. Two-step sign-in
// is then set up at their first sign-in.

/** How long a setup link works. */
export const SETUP_LINK_DAYS = 7;

export const LAST_SYSTEM_ADMIN =
  "There has to be at least one system admin who can sign in.";
const TAKEN = "That's already a system admin.";

const byId = z.object({ id: z.string().min(1) }).strict();
const byEmail = z
  .object({ email: z.string().trim().toLowerCase().pipe(z.email()) })
  .strict();

const nameField = (what: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter your ${what}.`)
    .max(50, `Keep your ${what} to 50 characters or fewer.`);

/** A system admin's own first and last name. */
export const systemAdminNameInput = z
  .object({
    firstName: nameField("first name"),
    lastName: nameField("last name"),
  })
  .strict();

/** Each field's first problem, keyed by field, as a form shows them. */
function fieldProblems(error: z.ZodError): Record<string, string[]> {
  const problems: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "");
    problems[key] ??= [issue.message];
  }
  return problems;
}

export type SetupLink = {
  id: string;
  email: string;
  link: string;
  expiresAt: Date;
};

const hashOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** A new setup link: the token goes in the link, only its hash is kept. */
function newSetupLink(at: Date) {
  const token = randomBytes(32).toString("base64url");
  return {
    link: appUrl(`/system/set-up/${token}`),
    hash: hashOf(token),
    expiresAt: new Date(at.getTime() + SETUP_LINK_DAYS * 24 * 60 * 60 * 1000),
  };
}

/** One system admin's change at a time, so two can't each leave the other the last. */
const takeTurn = (tx: Database) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext('last-system-admin'))`);

/** The acting system admin's name, or null when they're no longer one. */
async function actorName(tx: Database, by: string) {
  const [actor] = await tx
    .select({
      email: systemAdmins.email,
      firstName: systemAdmins.firstName,
      lastName: systemAdmins.lastName,
    })
    .from(systemAdmins)
    .where(eq(systemAdmins.id, by));
  return actor ? systemAdminName(actor) : null;
}

async function target(tx: Database, id: string) {
  const [row] = await tx
    .select({
      id: systemAdmins.id,
      email: systemAdmins.email,
      firstName: systemAdmins.firstName,
      lastName: systemAdmins.lastName,
      setUp: systemAdmins.twoFactorEnabled,
    })
    .from(systemAdmins)
    .where(eq(systemAdmins.id, id));
  if (!row) throw new NotFound("That system admin");
  return {
    id: row.id,
    email: row.email,
    firstName: row.firstName,
    name: systemAdminName(row),
    setUp: row.setUp,
  };
}

/** Another system admin than the one acting: never their own login. */
async function someoneElse(tx: Database, by: string, id: string) {
  if (id === by) throw new Forbidden();
  return target(tx, id);
}

/** Refuses a change that would leave nobody else with two-step sign-in set up. */
async function keepSomeoneWhoCanSignIn(tx: Database, leaving: string) {
  const [left] = await tx
    .select({ n: count() })
    .from(systemAdmins)
    .where(
      and(
        ne(systemAdmins.id, leaving),
        eq(systemAdmins.twoFactorEnabled, true),
      ),
    );
  if (!left?.n) throw new InvalidInput("", LAST_SYSTEM_ADMIN);
}

/** Runs a system admin's change, its refusals answered as an action's are. */
async function asSystemAdmin<T>(
  db: Database,
  by: string,
  work: (tx: Database, actorName: string, at: Date) => Promise<T>,
): Promise<ActionResult<T>> {
  try {
    const data = await transactionThenDeliver(db, async (tx) => {
      await takeTurn(tx);
      const actor = await actorName(tx, by);
      if (!actor) throw new SignedOut();
      return work(tx, actor, now());
    });
    return { ok: true, data };
  } catch (error) {
    if (error instanceof SignedOut)
      return { ok: false, error: "not-signed-in" };
    if (error instanceof Forbidden) return { ok: false, error: "forbidden" };
    if (error instanceof NotFound) return { ok: false, error: "not-found" };
    if (error instanceof InvalidInput) {
      return {
        ok: false,
        error: "invalid-input",
        fieldErrors: error.fieldErrors,
      };
    }
    throw error;
  }
}

class SignedOut extends Error {}

function parsed<S extends z.ZodType>(
  schema: S,
  input: unknown,
): z.output<S> | null {
  const result = schema.safeParse(input);
  return result.success ? result.data : null;
}

const invalid = (field: string, message: string): ActionResult<never> => ({
  ok: false,
  error: "invalid-input",
  fieldErrors: { [field]: [message] },
});

/** Adds a system admin by email, with a link for them to set their password. */
export async function addSystemAdmin(
  db: Database,
  by: string,
  input: unknown,
): Promise<ActionResult<SetupLink>> {
  const fields = parsed(byEmail, input);
  if (!fields) {
    return invalid("email", "Enter an email address, like name@example.com.");
  }
  const { email } = fields;
  return asSystemAdmin(db, by, async (tx, actorName, at) => {
    const [taken] = await tx
      .select({ id: systemAdmins.id })
      .from(systemAdmins)
      .where(sql`lower(${systemAdmins.email}) = ${email}`);
    if (taken) throw new InvalidInput("email", TAKEN);
    const id = crypto.randomUUID();
    const setup = newSetupLink(at);
    await tx.insert(systemAdmins).values({
      id,
      name: email,
      email,
      addedBySystemAdminId: by,
      setupLinkHash: setup.hash,
      setupLinkExpiresAt: setup.expiresAt,
      createdAt: at,
      updatedAt: at,
    });
    await tellOtherSystemAdmins(tx, {
      news: "added-other",
      about: email,
      by: actorName,
      except: [by, id],
    });
    await recordAudit(
      tx,
      { systemAdmin: actorName },
      {
        action: "system-admins.add",
        summary: "Added a system admin",
        recordType: "system-admin",
        recordId: id,
        recordName: email,
      },
      at,
    );
    return { id, email, link: setup.link, expiresAt: setup.expiresAt };
  });
}

/** Removes a system admin: they're signed out everywhere and can't sign in again. */
export async function removeSystemAdmin(
  db: Database,
  by: string,
  input: unknown,
): Promise<ActionResult<{ id: string; email: string; name: string }>> {
  const fields = parsed(byId, input);
  if (!fields) return { ok: false, error: "not-found" };
  return asSystemAdmin(db, by, async (tx, actorName, at) => {
    const removed = await someoneElse(tx, by, fields.id);
    await keepSomeoneWhoCanSignIn(tx, removed.id);
    // Their sessions, password and two-step sign-in go with the row.
    await endSystemAdminSessions(tx, removed.id);
    await tx.delete(systemAdmins).where(eq(systemAdmins.id, removed.id));
    await forgetWrongPasswords(tx, removed.email, "system");
    await queueSystemAdminSignInEmail(tx, {
      news: "removed",
      firstName: removed.firstName,
      by: actorName,
      to: removed.email,
    });
    await tellOtherSystemAdmins(tx, {
      news: "removed-other",
      about: removed.name,
      by: actorName,
      except: [by, removed.id],
    });
    await recordAudit(
      tx,
      { systemAdmin: actorName },
      {
        action: "system-admins.remove",
        summary: "Removed a system admin",
        recordType: "system-admin",
        recordId: removed.id,
        recordName: removed.name,
      },
      at,
    );
    return { id: removed.id, email: removed.email, name: removed.name };
  });
}

/**
 * Resets a system admin: no password and no two-step sign-in, signed out
 * everywhere, and a new link to set a password, in place of any old one.
 */
export async function resetSystemAdmin(
  db: Database,
  by: string,
  input: unknown,
): Promise<ActionResult<SetupLink>> {
  const fields = parsed(byId, input);
  if (!fields) return { ok: false, error: "not-found" };
  return asSystemAdmin(db, by, async (tx, actorName, at) => {
    const reset = await someoneElse(tx, by, fields.id);
    await keepSomeoneWhoCanSignIn(tx, reset.id);
    const setup = newSetupLink(at);
    await clearSignIn(tx, reset.id, reset.email);
    // Only one who could sign in has a sign-in to be told was reset.
    if (reset.setUp) {
      await queueSystemAdminSignInEmail(tx, {
        news: "reset",
        firstName: reset.firstName,
        by: actorName,
        to: reset.email,
      });
    }
    await tx
      .update(systemAdmins)
      .set({
        setupLinkHash: setup.hash,
        setupLinkExpiresAt: setup.expiresAt,
        updatedAt: at,
      })
      .where(eq(systemAdmins.id, reset.id));
    await tellOtherSystemAdmins(tx, {
      news: "reset-other",
      about: reset.name,
      by: actorName,
      except: [by, reset.id],
    });
    await recordAudit(
      tx,
      { systemAdmin: actorName },
      {
        action: "system-admins.reset",
        summary: "Reset a system admin's password and two-step sign-in",
        recordType: "system-admin",
        recordId: reset.id,
        recordName: reset.name,
        change: { field: "Password and two-step sign-in", withheld: true },
      },
      at,
    );
    return {
      id: reset.id,
      email: reset.email,
      link: setup.link,
      expiresAt: setup.expiresAt,
    };
  });
}

/**
 * A new setup link for a system admin who hasn't used theirs yet, in place of
 * the one sent before. Their sign-in isn't set up, so nothing else changes.
 */
export async function renewSetupLink(
  db: Database,
  by: string,
  input: unknown,
): Promise<ActionResult<SetupLink>> {
  const fields = parsed(byId, input);
  if (!fields) return { ok: false, error: "not-found" };
  return asSystemAdmin(db, by, async (tx, actorName, at) => {
    const waiting = await someoneElse(tx, by, fields.id);
    // One who's set up is reset instead, which tells them.
    if (waiting.setUp) throw new NotFound("That setup link");
    const setup = newSetupLink(at);
    await tx
      .update(systemAdmins)
      .set({
        setupLinkHash: setup.hash,
        setupLinkExpiresAt: setup.expiresAt,
        updatedAt: at,
      })
      .where(eq(systemAdmins.id, waiting.id));
    await recordAudit(
      tx,
      { systemAdmin: actorName },
      {
        action: "system-admins.new-setup-link",
        summary: "Made a new setup link for a system admin",
        recordType: "system-admin",
        recordId: waiting.id,
        recordName: waiting.name,
      },
      at,
    );
    return {
      id: waiting.id,
      email: waiting.email,
      link: setup.link,
      expiresAt: setup.expiresAt,
    };
  });
}

/**
 * No password, no two-step sign-in and no sessions: what a reset leaves. A
 * change of email still waiting is cancelled too, so a link someone took
 * can't be opened after the real owner is reset.
 */
export async function clearSignIn(tx: Database, id: string, email: string) {
  await tx
    .delete(systemAdminSignInMethods)
    .where(eq(systemAdminSignInMethods.userId, id));
  await tx
    .delete(systemAdminTwoFactors)
    .where(eq(systemAdminTwoFactors.userId, id));
  await tx
    .update(systemAdmins)
    .set({
      twoFactorEnabled: false,
      pendingEmail: null,
      pendingEmailHash: null,
      pendingEmailExpiresAt: null,
    })
    .where(eq(systemAdmins.id, id));
  await endSystemAdminSessions(tx, id);
  await forgetWrongPasswords(tx, email, "system");
}

/** Every system admin's address, set up or not: HQ's warnings go to each. */
export async function systemAdminAddresses(db: Database): Promise<string[]> {
  const rows = await db
    .select({ email: systemAdmins.email })
    .from(systemAdmins)
    .orderBy(systemAdmins.createdAt);
  return rows.map((r) => r.email);
}

export type SystemAdminRow = {
  id: string;
  /** Their name, or their email until they've given one. */
  name: string;
  initials: string;
  email: string;
  setUp: boolean;
  addedAt: Date;
  /** Who added them; null for one the recovery command made, or whose adder is gone. */
  addedBy: string | null;
  /** The one added before every other. */
  first: boolean;
  /** Until when their setup link works, while one is waiting. */
  linkUntil: Date | null;
};

/** The System admins page's list, oldest first. */
export async function listSystemAdmins(
  db: Database,
): Promise<SystemAdminRow[]> {
  const adder = alias(systemAdmins, "adder");
  const rows = await db
    .select({
      id: systemAdmins.id,
      email: systemAdmins.email,
      firstName: systemAdmins.firstName,
      lastName: systemAdmins.lastName,
      setUp: systemAdmins.twoFactorEnabled,
      addedAt: systemAdmins.createdAt,
      linkUntil: systemAdmins.setupLinkExpiresAt,
      linkHash: systemAdmins.setupLinkHash,
      adderEmail: adder.email,
      adderFirstName: adder.firstName,
      adderLastName: adder.lastName,
    })
    .from(systemAdmins)
    .leftJoin(adder, eq(adder.id, systemAdmins.addedBySystemAdminId))
    .orderBy(systemAdmins.createdAt, systemAdmins.email);
  return rows.map((r, i) => ({
    id: r.id,
    name: systemAdminName(r),
    initials: systemAdminInitials(r),
    email: r.email,
    setUp: r.setUp,
    addedAt: r.addedAt,
    addedBy:
      r.adderEmail === null
        ? null
        : systemAdminName({
            email: r.adderEmail,
            firstName: r.adderFirstName,
            lastName: r.adderLastName,
          }),
    first: i === 0,
    linkUntil: r.linkHash ? r.linkUntil : null,
  }));
}

/**
 * Saves a system admin's own first and last name, from the setup that asks
 * once or from Settings. They show by it at once, and changes recorded from
 * now on carry it; ones recorded before keep the name they had then.
 */
export async function saveSystemAdminName(
  db: Database,
  id: string,
  input: unknown,
): Promise<ActionResult<{ name: string }>> {
  const fields = systemAdminNameInput.safeParse(input);
  if (!fields.success) {
    return {
      ok: false,
      error: "invalid-input",
      fieldErrors: fieldProblems(fields.error),
    };
  }
  return asSystemAdmin(db, id, async (tx, _actor, at) => {
    const name = systemAdminName({ ...fields.data, email: "" });
    const [before] = await tx
      .select({
        firstName: systemAdmins.firstName,
        lastName: systemAdmins.lastName,
      })
      .from(systemAdmins)
      .where(eq(systemAdmins.id, id));
    // The same name again changes nothing, so it isn't recorded either.
    if (
      before?.firstName === fields.data.firstName &&
      before.lastName === fields.data.lastName
    ) {
      return { name };
    }
    await tx
      .update(systemAdmins)
      .set({ ...fields.data, updatedAt: at })
      .where(eq(systemAdmins.id, id));
    await recordAudit(
      tx,
      { systemAdmin: name },
      {
        action: "system-admins.set-name",
        summary: "Set their name",
        recordType: "system-admin",
        recordId: id,
        recordName: name,
      },
      at,
    );
    return { name };
  });
}

/** The system admin a setup link is for, while it still works. */
export async function setupLinkFor(
  db: Database,
  token: string,
): Promise<{
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
} | null> {
  if (!token) return null;
  const [row] = await db
    .select({
      id: systemAdmins.id,
      email: systemAdmins.email,
      firstName: systemAdmins.firstName,
      lastName: systemAdmins.lastName,
    })
    .from(systemAdmins)
    .where(
      and(
        eq(systemAdmins.setupLinkHash, hashOf(token)),
        gt(systemAdmins.setupLinkExpiresAt, now()),
      ),
    );
  return row ?? null;
}

const newPassword = z
  .string()
  .min(MIN_PASSWORD_LENGTH)
  .max(MAX_PASSWORD_LENGTH);

const setUpInput = systemAdminNameInput.extend({ password: newPassword });

/**
 * Sets a system admin's name and password from their setup link, once: the
 * link stops working. Two-step sign-in is set up at the sign-in that follows.
 */
export async function setUpFromLink(
  db: Database,
  token: string,
  input: unknown,
): Promise<
  | { ok: true; email: string }
  | { ok: false; error: "expired" | "password" }
  | { ok: false; error: "name"; fieldErrors: Record<string, string[]> }
> {
  const fields = setUpInput.safeParse(input);
  if (!fields.success) {
    const problems = fieldProblems(fields.error);
    if (problems.password) return { ok: false, error: "password" };
    return { ok: false, error: "name", fieldErrors: problems };
  }
  const { password, ...name } = fields.data;
  const hash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const at = now();
    // Taken in one step, so two sends of the same link can't both use it.
    const [admin] = await tx
      .update(systemAdmins)
      .set({
        ...name,
        setupLinkHash: null,
        setupLinkExpiresAt: null,
        updatedAt: at,
      })
      .where(
        and(
          eq(systemAdmins.setupLinkHash, hashOf(token)),
          gt(systemAdmins.setupLinkExpiresAt, at),
        ),
      )
      .returning({ id: systemAdmins.id, email: systemAdmins.email });
    if (!admin) return { ok: false, error: "expired" } as const;
    await clearSignIn(tx, admin.id, admin.email);
    await tx.insert(systemAdminSignInMethods).values({
      id: crypto.randomUUID(),
      accountId: admin.id,
      providerId: "credential",
      userId: admin.id,
      password: hash,
      createdAt: at,
      updatedAt: at,
    });
    return { ok: true, email: admin.email } as const;
  });
}
