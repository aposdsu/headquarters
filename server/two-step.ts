import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  higher,
  TWO_STEP_DEFAULTS,
  TWO_STEP_LEVELS,
  type TwoStepCounts,
  type TwoStepLevel,
  type TwoStepSettings,
} from "../lib/two-step.ts";
import type { Database } from "./db/index.ts";
import {
  accounts,
  admins,
  chapterSettings,
  members,
  twoFactors,
} from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import { memberNameColumns, shownFirstName } from "./members/name.ts";
import { givesPermissions, twoStepResetHeld } from "./members/sign-in-guard.ts";
import { loadAccess } from "./permissions/check.ts";

// Members' two-step sign-in: the system admin's rules, and what they mean for
// one account. What a member set up (Better Auth's `twoFactorEnabled` and its
// two_factor row) is kept when a rule is turned Off, so turning it back on
// asks them again; the rules decide whether it's asked for.

/** The rules' rows in chapter_settings. */
const KEYS = {
  everyone: "twoStepEveryone",
  admins: "twoStepAdmins",
  kinds: "twoStepKinds",
} as const;

const asLevel = (value: string | undefined): TwoStepLevel | undefined =>
  TWO_STEP_LEVELS.find((level) => level === value);

/** The system admin's rules, with the defaults for any not saved yet. */
export async function getTwoStepSettings(
  db: Database,
): Promise<TwoStepSettings> {
  const rows = await db
    .select()
    .from(chapterSettings)
    .where(inArray(chapterSettings.name, Object.values(KEYS)));
  const saved = new Map(rows.map((r) => [r.name, r.value]));
  const kinds = saved.get(KEYS.kinds)?.split(",");
  return {
    everyone: asLevel(saved.get(KEYS.everyone)) ?? TWO_STEP_DEFAULTS.everyone,
    admins: asLevel(saved.get(KEYS.admins)) ?? TWO_STEP_DEFAULTS.admins,
    app: kinds ? kinds.includes("app") : TWO_STEP_DEFAULTS.app,
    email: kinds ? kinds.includes("email") : TWO_STEP_DEFAULTS.email,
  };
}

export async function saveTwoStepSettings(
  db: Database,
  settings: TwoStepSettings,
) {
  const kinds = [settings.app && "app", settings.email && "email"]
    .filter(Boolean)
    .join(",");
  const values = [
    { name: KEYS.everyone, value: settings.everyone },
    { name: KEYS.admins, value: higher(settings.admins, settings.everyone) },
    { name: KEYS.kinds, value: kinds },
  ];
  await db
    .insert(chapterSettings)
    .values(values)
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: sql`excluded.value` },
    });
}

export type TwoStepRule = {
  /** What the rules ask of this account. */
  level: TwoStepLevel;
  /** Which kinds it may use. */
  app: boolean;
  email: boolean;
  /** It has set two-step sign-in up (kept while the rule is Off). */
  setUp: boolean;
  /** It's the system admin login, whose authenticator app is always required. */
  systemAdmin: boolean;
  /** The chapter member, when it's one. */
  memberId: string | null;
  /** The sign-in email, where emailed codes go. */
  address: string;
};

/**
 * What the rules ask of one account. The system admin login always needs its
 * authenticator app; a member's rule is the admins' one when they're an admin,
 * and Off while the `two-step-sign-in` switch is off for them.
 */
export async function twoStepRule(
  db: Database,
  accountId: string,
): Promise<TwoStepRule | null> {
  const [account] = await db
    .select({
      systemAdmin: accounts.isSystemAdmin,
      setUp: accounts.twoFactorEnabled,
      email: accounts.email,
      memberId: members.id,
      admin: admins.memberId,
    })
    .from(accounts)
    .leftJoin(members, eq(members.accountId, accounts.id))
    .leftJoin(admins, eq(admins.memberId, members.id))
    .where(eq(accounts.id, accountId));
  if (!account) return null;
  const base = {
    setUp: account.setUp,
    systemAdmin: account.systemAdmin,
    memberId: account.memberId,
    address: account.email,
  };
  if (account.systemAdmin) {
    return { ...base, level: "required", app: true, email: false };
  }
  const settings = await getTwoStepSettings(db);
  const level = account.admin ? settings.admins : settings.everyone;
  const off = { ...base, level: "off" as const, app: false, email: false };
  if (level === "off" || !account.memberId) return off;
  const access = await loadAccess(db, account.memberId);
  if (!(await isOn(db, "two-step-sign-in", access))) return off;
  return { ...base, level, app: settings.app, email: settings.email };
}

/**
 * Whether a signed-in account must set up two-step sign-in before it can
 * open anything: the rules require it and it hasn't. Cheap while both rules
 * are Off, so it can run on every request.
 */
export async function mustSetUpTwoStep(
  db: Database,
  account: { id: string; twoFactorEnabled?: boolean | null },
): Promise<boolean> {
  if (account.twoFactorEnabled) return false;
  const { everyone, admins } = await getTwoStepSettings(db);
  if (everyone !== "required" && admins !== "required") return false;
  const rule = await twoStepRule(db, account.id);
  return Boolean(rule && !rule.systemAdmin && rule.level === "required");
}

/** Whether an account has an authenticator app set up, not only email codes. */
export async function hasAuthenticatorApp(db: Database, accountId: string) {
  const [row] = await db
    .select({ verified: twoFactors.verified })
    .from(twoFactors)
    .where(eq(twoFactors.userId, accountId));
  return row?.verified === true;
}

/** The members who have set two-step sign-in up. */
export async function withTwoStep(db: Database): Promise<string[]> {
  const rows = await db
    .select({ id: members.id })
    .from(members)
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(and(eq(accounts.twoFactorEnabled, true), isNull(members.removedAt)));
  return rows.map((r) => r.id);
}

export type TwoStepResetOffer = {
  firstName: string;
  /** They can change permissions, so only the system admin can reset it. */
  admin: boolean;
  /** They must set it up again at their next sign-in. */
  required: boolean;
  /** Their address, when emails to it bounce. */
  bouncing: string | null;
  /** Why an officer can't reset it yet; the system admin still can. */
  held: string | null;
};

/**
 * What an officer is told before resetting someone's two-step sign-in, or
 * null when they haven't set it up.
 */
export async function twoStepResetOffer(
  db: Database,
  memberId: string,
): Promise<TwoStepResetOffer | null> {
  const [member] = await db
    .select({
      ...memberNameColumns,
      accountId: accounts.id,
      email: accounts.email,
      bouncedAt: members.emailBouncedAt,
      emailChangedAt: accounts.emailChangedByOfficerAt,
    })
    .from(members)
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(
      and(
        eq(members.id, memberId),
        isNull(members.removedAt),
        eq(accounts.twoFactorEnabled, true),
      ),
    );
  if (!member) return null;
  const rule = await twoStepRule(db, member.accountId);
  const firstName = shownFirstName(member);
  const admin = await givesPermissions(db, memberId);
  return {
    firstName,
    admin,
    required: rule?.level === "required",
    bouncing: member.bouncedAt ? member.email : null,
    held: admin
      ? null
      : await twoStepResetHeld(db, firstName, member.emailChangedAt),
  };
}

/**
 * How many members have and haven't set two-step sign-in up, for the
 * confirmations before changing a rule: everyone, and the admins alone.
 * Someone removed from the chapter isn't asked for anything.
 */
export async function twoStepCounts(db: Database): Promise<TwoStepCounts> {
  const rows = await db
    .select({
      admin: sql<boolean>`${admins.memberId} is not null`,
      setUp: accounts.twoFactorEnabled,
      count: sql<number>`count(*)::int`,
    })
    .from(members)
    .innerJoin(
      accounts,
      and(
        eq(accounts.id, members.accountId),
        eq(accounts.isSystemAdmin, false),
      ),
    )
    .leftJoin(admins, eq(admins.memberId, members.id))
    .where(isNull(members.removedAt))
    .groupBy(sql`1`, accounts.twoFactorEnabled);
  const count = (admin: boolean | null, setUp: boolean) =>
    rows
      .filter((r) => (admin === null || r.admin === admin) && r.setUp === setUp)
      .reduce((sum, r) => sum + r.count, 0);
  return {
    everyone: { setUp: count(null, true), notSetUp: count(null, false) },
    admins: { setUp: count(true, true), notSetUp: count(true, false) },
  };
}
