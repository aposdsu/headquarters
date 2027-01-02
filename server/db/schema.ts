import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnnouncementAudience } from "../../lib/announcements.ts";
import type { BlogFields, PostState, Readers } from "../../lib/blog.ts";
import type { ReportedMessage } from "../../lib/messages/parts/reports.ts";
import type { Repeat } from "../../lib/repeat.ts";
import { ACTOR_KINDS, ACTOR_ROLES, AUDIT_VERBS } from "../audit-kinds.ts";
import { now } from "../clock.ts";
import type { LinkPreview } from "../links/preview.ts";

// New tables go here; run `pnpm db:generate` to write the migration. Changes
// are expand-then-contract: the code already deployed
// must keep working against the new schema.

// Times come from server/clock.ts, so a test that pins the clock sees them;
// the database default only covers rows written outside the app.

export const members = pgTable(
  "members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    // Asked during onboarding; no screen shows it yet.
    middleName: text("middle_name"),
    // The onboarding step a new member has reached: 1 about them, 2 contact,
    // 3 the chapter's fields. Null for everyone not being onboarded.
    onboardingStep: smallint("onboarding_step"),
    // Shown everywhere in place of the first name. Read names
    // through server/members/name.ts, never these columns directly.
    preferredFirstName: text("preferred_first_name"),
    // "he/him", "she/her", "they/them" or the member's own words.
    pronouns: text("pronouns"),
    // Officers can add a member who has no email yet. Profiles show it
    // as the contact email.
    email: text("email"),
    // Set when Gmail reported the email undelivered: HQ sends nothing to it
    // until an officer saves a corrected address or says this one works.
    emailBouncedAt: timestamp("email_bounced_at", { withTimezone: true }),
    // When an officer last said this address works; null for a new one. A
    // notice about an email sent before then doesn't mark it again.
    emailWorkingSince: timestamp("email_working_since", { withTimezone: true }),
    // Who last corrected the email of someone with no account yet, when it was
    // someone who can't change permissions: whoever gives this member that
    // permission is asked to check the address.
    emailCorrectedByMemberId: uuid("email_corrected_by_member_id").references(
      (): AnyPgColumn => members.id,
      { onDelete: "set null" },
    ),
    phone: text("phone"),
    // The birthday without its year, which profiles never show.
    birthdayMonth: smallint("birthday_month"),
    birthdayDay: smallint("birthday_day"),
    // The PNM class their APOonline record names, kept as written and shown in
    // place of the one worked out from their terms, unless an officer corrected
    // it (pnmClassCorrections). Null for everyone else.
    importedPnmClass: text("imported_pnm_class"),
    // The account they sign in with, once they have one.
    accountId: text("account_id")
      .unique()
      .references((): AnyPgColumn => accounts.id, { onDelete: "set null" }),
    // When an officer removed them from the chapter: they can't sign in and
    // leave the roster, while their name and history stay for reports.
    // Restoring clears both.
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedByMemberId: uuid("removed_by_member_id").references(
      (): AnyPgColumn => members.id,
      { onDelete: "set null" },
    ),
    // When an officer deleted the account, and who: their personal details
    // are gone and only the name stays, for the chapter's history. A deleted
    // account is always removed from the chapter too, and is never restored.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedByMemberId: uuid("deleted_by_member_id").references(
      (): AnyPgColumn => members.id,
      { onDelete: "set null" },
    ),
    // How their own progress rows are sorted on Home and Requirements; null
    // is the starting order, most behind first.
    progressSort: text("progress_sort"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  // One member per email, whatever its letter case.
  (t) => [
    uniqueIndex("members_email_unique").on(sql`lower(${t.email})`),
    check("members_onboarding_step", sql`${t.onboardingStep} between 1 and 3`),
    check(
      "members_progress_sort",
      sql`${t.progressSort} is null or ${t.progressSort} in ('behind', 'needed', 'name')`,
    ),
    // A month and day that exist in some year (February 29 included), or neither.
    check(
      "members_birthday",
      sql`(${t.birthdayMonth} is null and ${t.birthdayDay} is null) or (${t.birthdayMonth} between 1 and 12 and ${t.birthdayDay} between 1 and 31 and make_date(2000, ${t.birthdayMonth}, ${t.birthdayDay}) is not null)`,
    ),
  ],
);

// Better Auth's tables. Property names are the ones Better Auth asks for;
// columns are snake_case like the rest of HQ. An account is a sign-in, not a
// member: members.accountId links a member to their account.

export const accounts = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    // Better Auth's two-step plugin field.
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    // No longer read or written: system admins have their own accounts. Kept
    // until no running version of HQ uses it.
    isSystemAdmin: boolean("is_system_admin").notNull().default(false),
    // "Record my visits": whether PostHog records this member's visits. On
    // until the member turns it off.
    recordVisits: boolean("record_visits").notNull().default(true),
    // When an officer forced a password reset. Until the member sets a new
    // password from the emailed link, their old password is refused.
    passwordResetForcedAt: timestamp("password_reset_forced_at", {
      withTimezone: true,
    }),
    // When someone else last reset their two-step sign-in, and when a sign-in
    // email an officer chose for them took over: the two are kept a day apart.
    twoStepResetAt: timestamp("two_step_reset_at", { withTimezone: true }),
    emailChangedByOfficerAt: timestamp("email_changed_by_officer_at", {
      withTimezone: true,
    }),
    // Kept here because signing out deletes the session that would have said.
    lastSignedInAt: timestamp("last_signed_in_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    // Better Auth looks emails up in lower case; one account per email, whatever its case.
    uniqueIndex("user_email_unique").on(sql`lower(${t.email})`),
  ],
);

/**
 * Better Auth's two-step plugin table: an account's authenticator secret and
 * backup codes, both encrypted by Better Auth. No row means two-step sign-in
 * isn't set up yet.
 */
export const twoFactors = pgTable(
  "two_factor",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count")
      .notNull()
      .default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    // When the authenticator app was set up or last changed, for Settings.
    setUpAt: timestamp("set_up_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    index("two_factor_user_id_idx").on(t.userId),
    index("two_factor_secret_idx").on(t.secret),
  ],
);

export const sessions = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

/** How an account signs in: "credential" holds the password hash; Google comes later. */
export const signInMethods = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const verifications = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

// The system admins' own sign-in: a second Better Auth (server/system-auth.ts)
// on tables of its own, so a system admin is never a member account. The same
// email can be both, each with its own password, two-step sign-in and
// sessions, and neither login can open the other's.

export const systemAdmins = pgTable(
  "system_admins",
  {
    id: text("id").primaryKey(),
    // Better Auth asks for a name; it's the email, since nothing shows it.
    name: text("name").notNull(),
    // The name shown for them, given at setup or asked once after signing in.
    // Null for one from before names, and for one the recovery command made,
    // until they give it; until then they show by email.
    firstName: text("first_name"),
    lastName: text("last_name"),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    // Better Auth's two-step plugin field. No system page opens until it's on.
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    // Who added them; null when the recovery command made them.
    addedBySystemAdminId: text("added_by_system_admin_id").references(
      (): AnyPgColumn => systemAdmins.id,
      { onDelete: "set null" },
    ),
    // The link they set their password from: only its hash, and until when.
    // Null once used, and for a login the recovery command made.
    setupLinkHash: text("setup_link_hash"),
    setupLinkExpiresAt: timestamp("setup_link_expires_at", {
      withTimezone: true,
    }),
    // An email change waiting for its link to be opened: the new address, the
    // link's hash and until when it works. The email changes only once it is.
    pendingEmail: text("pending_email"),
    pendingEmailHash: text("pending_email_hash"),
    pendingEmailExpiresAt: timestamp("pending_email_expires_at", {
      withTimezone: true,
    }),
    lastSignedInAt: timestamp("last_signed_in_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    uniqueIndex("system_admins_email_unique").on(sql`lower(${t.email})`),
    uniqueIndex("system_admins_setup_link_unique").on(t.setupLinkHash),
    uniqueIndex("system_admins_pending_email_unique").on(t.pendingEmailHash),
  ],
);

/**
 * A system admin's own display choices that follow them to every device,
 * such as how many rows a table shows. The same as members' preferences.
 */
export const systemAdminPreferences = pgTable(
  "system_admin_preferences",
  {
    systemAdminId: text("system_admin_id")
      .notNull()
      .references(() => systemAdmins.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    value: jsonb("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [primaryKey({ columns: [t.systemAdminId, t.name] })],
);

export const systemAdminSessions = pgTable(
  "system_admin_sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => systemAdmins.id, { onDelete: "cascade" }),
  },
  (t) => [index("system_admin_sessions_user_id_idx").on(t.userId)],
);

/** A system admin's password hash, in the "credential" row. */
export const systemAdminSignInMethods = pgTable(
  "system_admin_sign_in_methods",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => systemAdmins.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("system_admin_sign_in_methods_user_id_idx").on(t.userId)],
);

/** A system admin's authenticator secret and backup codes, encrypted by Better Auth. */
export const systemAdminTwoFactors = pgTable(
  "system_admin_two_factors",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => systemAdmins.id, { onDelete: "cascade" }),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count")
      .notNull()
      .default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    // When the authenticator app was set up or last changed, for Settings.
    setUpAt: timestamp("set_up_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    index("system_admin_two_factors_user_id_idx").on(t.userId),
    index("system_admin_two_factors_secret_idx").on(t.secret),
  ],
);

/** Better Auth's short-lived values for the system admins' sign-in, such as a sign-in waiting for its code. */
export const systemAdminVerifications = pgTable(
  "system_admin_verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [index("system_admin_verifications_identifier_idx").on(t.identifier)],
);

/** Sign-in attempt counts, kept in the database so every server shares them. */
export const rateLimits = pgTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

// Terms, groups, positions and permissions. A member's
// account type and every position are recorded per term, so past terms can
// still be reported on. Permissions come only from grants and the admin role,
// never from a position's or group's name.

export const terms = pgTable(
  "terms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull().unique(),
    // The term's address in links, given when it is made and never changed,
    // so renaming or deleting another term can't move it. Null only on rows
    // made outside the app.
    slug: text("slug").unique(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    // The term's last day, inclusive. Admins can change it.
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    // The day members start being measured against requirements. Null until
    // officers choose it, and until then nobody is behind.
    requirementsStartOn: date("requirements_start_on", { mode: "string" }),
    // The term screens show and edit by default. Permissions don't read
    // it: a term's dates decide whether its positions and grants count today.
    isCurrent: boolean("is_current").notNull().default(false),
  },
  (t) => [
    check("terms_dates_in_order", sql`${t.endsOn} >= ${t.startsOn}`),
    // Terms never overlap, so at most one term includes any day: the
    // permission check relies on it. Drizzle can't express an exclusion
    // constraint, so "terms_no_overlap" is added by hand at the end of
    // drizzle/0002_permissions.sql.
    uniqueIndex("terms_one_current")
      .on(t.isCurrent)
      .where(sql`${t.isCurrent}`),
  ],
);

export const accountTypes = pgTable(
  "account_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    // "Actives", for the roster's tabs. Every action sets it; the
    // default only keeps a row inserted without one (as earlier tests do) valid.
    pluralName: text("plural_name").notNull().default(""),
    // The place in the chapter's list, which sets the roster's tabs; equal
    // places are listed by name.
    sortOrder: integer("sort_order").notNull().default(0),
    buildsOnId: uuid("builds_on_id").references(
      (): AnyPgColumn => accountTypes.id,
    ),
    // Neither is read or written: there's no graduation order any more. They
    // stay because the version running during a deploy still reads them.
    graduationPlace: integer("graduation_place"),
    graduatesTo: boolean("graduates_to").notNull().default(false),
    // Deleting a type that past terms used only sets this, so those terms'
    // records keep it. A deleted type is gone from every list, and its
    // name can be used again.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("account_types_name_unique")
      .on(t.name)
      .where(sql`${t.deletedAt} is null`),
  ],
);

export const memberAccountTypes = pgTable(
  "member_account_types",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id),
    accountTypeId: uuid("account_type_id")
      .notNull()
      .references(() => accountTypes.id),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.termId] })],
);

export const groups = pgTable(
  "groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    // The group whose position holders are the chapter's officers.
    isExecutiveBoard: boolean("is_executive_board").notNull().default(false),
    // The Testers group, the people a feature switch is turned on for before
    // everyone. The migration creates it and the database won't delete it.
    // Otherwise it's an ordinary group.
    isTesters: boolean("is_testers").notNull().default(false),
    // Deleting a group only sets this (and on its positions), so past terms'
    // records keep them. A deleted group is gone from every list, and its
    // name can be used again.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("groups_name_unique")
      .on(t.name)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex("groups_one_executive_board")
      .on(t.isExecutiveBoard)
      .where(sql`${t.isExecutiveBoard}`),
    uniqueIndex("groups_one_testers")
      .on(t.isTesters)
      .where(sql`${t.isTesters}`),
  ],
);

/** The Testers group's id, the same in every database (drizzle/0004_feature_switches.sql). */
export const TESTERS_GROUP_ID = "7e57e700-0000-4000-8000-000000000001";

export const positions = pgTable(
  "positions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id),
    name: text("name").notNull(),
    // The position's own chapter Google account, shared by its holders.
    accountEmail: text("account_email"),
    // As for groups: past terms' holders keep a deleted position. A disabled
    // one has this too, so everything that leaves out deleted positions leaves
    // it out.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    // The chapter stopped using it. It can be enabled again, and one that's
    // only deleted can't.
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "positions_disabled_is_gone",
      sql`${t.disabledAt} is null or ${t.deletedAt} is not null`,
    ),
    uniqueIndex("positions_name_in_group")
      .on(t.groupId, t.name)
      .where(sql`${t.deletedAt} is null`),
  ],
);

/**
 * Who leads each group: the position on the executive board whose holders are
 * part of the group. A row says who led it from that day on, so a term that's
 * over still says who led it then. No position means nobody.
 */
export const groupLeaders = pgTable(
  "group_leaders",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id),
    fromDay: date("from_day").notNull(),
    positionId: uuid("position_id").references(() => positions.id),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.fromDay] }),
    index("group_leaders_position_idx").on(t.positionId),
  ],
);

/**
 * What a position was called, the group it was in and whether that made its
 * holders officers, in a term that's over. Written before any of them changes.
 * A term without a row had what the next later one with a row had, or what the
 * position has now.
 */
export const positionTerms = pgTable(
  "position_terms",
  {
    positionId: uuid("position_id")
      .notNull()
      .references(() => positions.id, { onDelete: "cascade" }),
    // It isn't a record that keeps a term from being deleted.
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // The group it was really in, which decides whom that group reaches in the
    // term. Correcting the record changes only the words beside it.
    groupId: uuid("group_id")
      .notNull()
      .references(() => groups.id),
    groupName: text("group_name").notNull(),
    officers: boolean("officers").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.positionId, t.termId] }),
    index("position_terms_term_idx").on(t.termId),
  ],
);

/**
 * The last disable or move of a position, for whoever made it to undo while
 * the message about it shows. Only the server reads it.
 */
export const positionUndos = pgTable("position_undos", {
  positionId: uuid("position_id")
    .primaryKey()
    .references(() => positions.id, { onDelete: "cascade" }),
  byMemberId: uuid("by_member_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  until: timestamp("until", { withTimezone: true }).notNull(),
  // What it took away, by table.
  removed: jsonb("removed").notNull(),
});

export const positionHolders = pgTable(
  "position_holders",
  {
    positionId: uuid("position_id")
      .notNull()
      .references(() => positions.id),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id),
    // The day they were given it, which can be before the term begins. Null
    // when that was before HQ kept it.
    heldFrom: date("held_from"),
    // History and nothing else: they were added once the term was over, or the
    // position was disabled after it. It gives them nothing, reaches them with
    // nothing and carries over to no later term.
    recordOnly: boolean("record_only").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.positionId, t.memberId, t.termId] }),
    index("position_holders_member_idx").on(t.memberId),
  ],
);

/**
 * Who was taken off a position while its term ran, and when: history to show,
 * never a position they have. It's apart from `position_holders` so nothing
 * that decides what someone may do or see can count it by accident.
 */
export const endedPositionHoldings = pgTable(
  "ended_position_holdings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    positionId: uuid("position_id")
      .notNull()
      .references(() => positions.id),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id),
    // Null when they were given it before HQ kept the day.
    heldFrom: date("held_from"),
    endedOn: date("ended_on").notNull(),
    // The position was disabled, so it shows whatever the chapter's setting
    // says about people taken off.
    positionDisabled: boolean("position_disabled").notNull().default(false),
  },
  (t) => [
    index("ended_position_holdings_member_idx").on(t.memberId),
    index("ended_position_holdings_position_idx").on(t.positionId, t.termId),
  ],
);

export const roles = pgTable("roles", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    // A name from server/permissions/list.ts.
    permission: text("permission").notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })],
);

/** A role given to one group, position, account type or member, for one term. */
export const grants = pgTable(
  "grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id),
    groupId: uuid("group_id").references(() => groups.id, {
      onDelete: "cascade",
    }),
    positionId: uuid("position_id").references(() => positions.id, {
      onDelete: "cascade",
    }),
    accountTypeId: uuid("account_type_id").references(() => accountTypes.id, {
      onDelete: "cascade",
    }),
    memberId: uuid("member_id").references(() => members.id, {
      onDelete: "cascade",
    }),
    // Grants "with approval" come later, with proposals; stored now so they
    // need no migration then. The check ignores them.
    needsApproval: boolean("needs_approval").notNull().default(false),
    approverMemberId: uuid("approver_member_id").references(() => members.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check(
      "grants_one_holder",
      sql`num_nonnulls(${t.groupId}, ${t.positionId}, ${t.accountTypeId}, ${t.memberId}) = 1`,
    ),
    index("grants_term_idx").on(t.termId),
    // The same role to the same holder for the same term is one grant.
    unique("grants_once")
      .on(
        t.roleId,
        t.termId,
        t.groupId,
        t.positionId,
        t.accountTypeId,
        t.memberId,
      )
      .nullsNotDistinct(),
  ],
);

/**
 * One permission added to or taken away from a single position's holders, on
 * top of what its roles give. It has no term: it lasts until it's removed.
 */
export const positionOverrides = pgTable(
  "position_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    positionId: uuid("position_id")
      .notNull()
      .references(() => positions.id, { onDelete: "cascade" }),
    // A name from server/permissions/list.ts.
    permission: text("permission").notNull(),
    effect: text("effect", { enum: ["add", "take-away"] }).notNull(),
    setByMemberId: uuid("set_by_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    setAt: timestamp("set_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check(
      "position_overrides_effect",
      sql`${t.effect} in ('add', 'take-away')`,
    ),
    // Adding and taking away the same permission at once means nothing.
    unique("position_overrides_once").on(t.positionId, t.permission),
  ],
);

/** The admin role: given by name, to anyone with an account, with no term. */
export const admins = pgTable("admins", {
  memberId: uuid("member_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  addedByMemberId: uuid("added_by_member_id").references(() => members.id),
  // The system admin who added them, by name then: words, as the audit log
  // keeps them. Null when a member added them, and on rows from before.
  addedBySystemAdmin: text("added_by_system_admin"),
  addedAt: timestamp("added_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
});

/**
 * Who changed what, and when. One entry per action (or per field it changed),
 * written in the same transaction as the change. It holds the record's id and
 * name, a summary in words, and the field's old and new values where they're
 * safe to keep; never the action's input, so no password, token or personal
 * detail can end up here.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    // Null when no member made the change; actorKind says who did. A member
    // with entries can't be deleted, so their changes never lose their name.
    actorMemberId: uuid("actor_member_id").references(() => members.id, {
      onDelete: "restrict",
    }),
    // Who made the change: a member, the system admin, a developer's command
    // or HQ itself (a timed rule). Null only on entries written by code from
    // before this column; those with no member read as the system admin, as
    // they did then.
    actorKind: text("actor_kind", { enum: ACTOR_KINDS }),
    // Which system admin, by their name then (their email, before they gave
    // one): words, not a link, so the entry still names them once they're
    // removed or renamed. Null for everyone else, and on entries from when
    // there was one system admin.
    actorName: text("actor_name"),
    // What the maker was then: an admin or a member, or the actor kind's own
    // role for anyone else. Null on entries from before it was kept.
    actorRole: text("actor_role", { enum: ACTOR_ROLES }),
    action: text("action").notNull(),
    // The action in one verb, for its column, sort and filter. Null on
    // entries from before it was kept; those have only their summary.
    verb: text("verb", { enum: AUDIT_VERBS }),
    summary: text("summary").notNull(),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    recordName: text("record_name").notNull(),
    // The part of the record that changed, and its value before and after,
    // as words. Null where the change has no one field or no value.
    field: text("field"),
    before: text("before"),
    after: text("after"),
    // The field held something never kept (a password, code, key, setup
    // link, a message's text or a member's contact details), so `before` and
    // `after` are empty on purpose.
    withheld: boolean("withheld").notNull().default(false),
    // For something new, the id its form sent and a keyed hash of what was
    // sent with it, to tell a retry from a second try that says something
    // else. Never shown, and nothing can be read back from the hash.
    requestId: text("request_id"),
    requestHash: text("request_hash"),
  },
  (t) => [
    uniqueIndex("audit_log_request_unique").on(t.action, t.requestId),
    index("audit_log_at_idx").on(t.at),
    index("audit_log_record_idx").on(t.recordType, t.recordId),
    // The person, action and type filters, each newest first.
    index("audit_log_actor_at_idx").on(t.actorMemberId, t.at),
    index("audit_log_verb_at_idx").on(t.verb, t.at),
    index("audit_log_record_type_at_idx").on(t.recordType, t.at),
    check(
      "audit_log_verb",
      sql`${t.verb} is null or ${t.verb} in (${sql.raw(AUDIT_VERBS.map((v) => `'${v}'`).join(", "))})`,
    ),
    check(
      "audit_log_actor_role",
      sql`${t.actorRole} is null or ${t.actorRole} in (${sql.raw(ACTOR_ROLES.map((v) => `'${v}'`).join(", "))})`,
    ),
    check(
      "audit_log_withheld_empty",
      sql`not ${t.withheld} or (${t.before} is null and ${t.after} is null)`,
    ),
    check(
      "audit_log_actor_kind",
      sql`${t.actorKind} in ('member', 'system-admin', 'developer', 'hq')`,
    ),
    // A member's entry names the member; anyone else's names no member.
    check(
      "audit_log_actor_matches",
      sql`${t.actorKind} is null or (${t.actorKind} = 'member') = (${t.actorMemberId} is not null)`,
    ),
    check(
      "audit_log_actor_name",
      sql`${t.actorName} is null or ${t.actorKind} = 'system-admin'`,
    ),
  ],
);

// Feature switches. One row per feature still being
// built; a feature with no row is off in production and on elsewhere.
export const featureSwitches = pgTable(
  "feature_switch",
  {
    // A name from server/features/list.ts.
    name: text("name").primaryKey(),
    state: text("state", { enum: ["off", "some", "everyone"] }).notNull(),
    changedAt: timestamp("changed_at", { withTimezone: true }),
    // Null when a developer changed it with the command.
    changedByMemberId: uuid("changed_by_member_id").references(
      () => members.id,
      { onDelete: "restrict" },
    ),
  },
  (t) => [
    check(
      "feature_switch_state",
      sql`${t.state} in ('off', 'some', 'everyone')`,
    ),
  ],
);

/**
 * Chapter settings: one row per setting the chapter has changed. A
 * setting with no row has its default (server/chapter-settings.ts), so a new
 * database works before anyone opens the setup checklist.
 */
export const chapterSettings = pgTable("chapter_settings", {
  // A key of CHAPTER_SETTING_DEFAULTS.
  name: text("name").primaryKey(),
  value: text("value").notNull(),
});

/** Who a switch set to "some" is on for: a group, position, account type or member each. */
export const featureSwitchAudience = pgTable(
  "feature_switch_audience",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    switchName: text("switch_name")
      .notNull()
      .references(() => featureSwitches.name, { onDelete: "cascade" }),
    groupId: uuid("group_id").references(() => groups.id, {
      onDelete: "cascade",
    }),
    positionId: uuid("position_id").references(() => positions.id, {
      onDelete: "cascade",
    }),
    accountTypeId: uuid("account_type_id").references(() => accountTypes.id, {
      onDelete: "cascade",
    }),
    memberId: uuid("member_id").references(() => members.id, {
      onDelete: "cascade",
    }),
  },
  (t) => [
    check(
      "feature_switch_audience_one_target",
      sql`num_nonnulls(${t.groupId}, ${t.positionId}, ${t.accountTypeId}, ${t.memberId}) = 1`,
    ),
    unique("feature_switch_audience_once")
      .on(t.switchName, t.groupId, t.positionId, t.accountTypeId, t.memberId)
      .nullsNotDistinct(),
  ],
);

// Background jobs. How to use them: .claude/skills/side-effects/SKILL.md.

/**
 * Work outside HQ (an email, a calendar change), written in the same
 * transaction as the change that caused it and carried out afterwards by the
 * delivery route, with retries.
 */
export const outbox = pgTable(
  "outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // One row per side effect, such as "invite-email:<invitation id>", so
    // queueing the same one twice is ignored.
    key: text("key").notNull().unique(),
    // Which handler carries it out (server/jobs/handlers.ts).
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull(),
    // Steps that already succeeded, so a retry doesn't do them again.
    doneSteps: text("done_steps")
      .array()
      .notNull()
      .default(sql`'{}'`),
    // Decides who tries it next: a refusal raises it at once, waits can count,
    // and a sweep that runs out of time sets it back to 0.
    attempts: integer("attempts").notNull().default(0),
    // How often it really failed.
    failures: integer("failures").notNull().default(0),
    // Its last try only waited, such as for a daily limit to pass.
    waiting: boolean("waiting").notNull().default(false),
    lastError: text("last_error"),
    // A delivery working on the row holds it until then, so two deliveries
    // at once don't both carry it out.
    claimedUntil: timestamp("claimed_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    doneAt: timestamp("done_at", { withTimezone: true }),
  },
  (t) => [
    index("outbox_pending_idx")
      .on(t.createdAt)
      .where(sql`${t.doneAt} is null`),
  ],
);

/**
 * Work for later, such as a reminder, timed to a 15-minute slot
 * so jobs that fall together share one wake of the database. When its slot
 * comes it moves to the outbox.
 */
export const scheduledJob = pgTable(
  "scheduled_job",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull().unique(),
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull(),
    runAt: timestamp("run_at", { withTimezone: true }).notNull(),
    // When QStash was asked to call HQ at runAt. Jobs more than 7 days out
    // wait for the daily sweep to do it.
    handedOverAt: timestamp("handed_over_at", { withTimezone: true }),
    // When it moved to the outbox.
    queuedAt: timestamp("queued_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    index("scheduled_job_waiting_idx")
      .on(t.runAt)
      .where(sql`${t.queuedAt} is null`),
  ],
);

/** Calls QStash made to HQ each day (UTC, like QStash's own daily limit), for the System page. */
export const jobCalls = pgTable("job_calls", {
  day: date("day").primaryKey(),
  calls: integer("calls").notNull(),
});

// HQ's own Google accounts. Members' Google tokens are Better Auth's, in
// `account`.

/**
 * What Google has said about the access each of HQ's own accounts has. The
 * access itself is in the environment (server/google/accounts.ts). One row for
 * each token since its first use, so a new one starts afresh, and a server
 * still running with the old one can't say the new one ended.
 */
export const googleAccess = pgTable(
  "google_access",
  {
    account: text("account").notNull(),
    // SHA-256 of the client and the refresh token. Never the token.
    tokenHash: text("token_hash").notNull(),
    // Set when Google ended it. HQ makes no calls with it again, and the
    // account's outbox rows wait for a new one.
    brokenAt: timestamp("broken_at", { withTimezone: true }),
    // Set when Google first refused a call for want of a permission.
    refusedAt: timestamp("refused_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.account, t.tokenHash] }),
    check(
      "google_access_account",
      sql`${t.account} in ('sending', 'calendar', 'files')`,
    ),
  ],
);

/**
 * Where the version before this one kept the accounts' access, encrypted.
 * Nothing reads or writes it now. It stays until no server runs that version,
 * and the release after this one drops it.
 */
export const googleConnections = pgTable(
  "google_connections",
  {
    // "sending" is notifications@, "calendar" is calendar@, "files" is the
    // account shared files are uploaded to Drive as.
    account: text("account").primaryKey(),
    email: text("email").notNull(),
    refreshToken: text("refresh_token").notNull(),
    scopes: text("scopes").array().notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    // The admin who signed in as the account. Empty once that member's
    // account is deleted.
    connectedBy: uuid("connected_by").references(() => members.id, {
      onDelete: "set null",
    }),
    // Set when Google revoked the token. HQ makes no calls for the account
    // until an admin connects it again, and its outbox rows wait.
    brokenAt: timestamp("broken_at", { withTimezone: true }),
    // Set when Google first refused a call because the account was connected
    // without a permission it needs. Cleared when it's connected again.
    refusedAt: timestamp("refused_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "google_connections_account",
      sql`${t.account} in ('sending', 'calendar', 'files')`,
    ),
  ],
);

// Stored files. Every object HQ puts in R2 has a row, written when its upload
// link is made and confirmed when the browser reports the upload done. Objects
// are deleted only through their row, which is kept and marked deleted.
export const storedFiles = pgTable(
  "stored_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull().unique(),
    bucket: text("bucket").notNull(),
    // A name from STORED_FILE_KINDS (server/storage/files.ts).
    kind: text("kind").notNull(),
    size: integer("size").notNull(),
    contentType: text("content_type").notNull(),
    // Null once the uploader's member record is deleted.
    uploadedBy: uuid("uploaded_by").references(() => members.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    // What it belongs to: the kind of record and its id.
    belongsToType: text("belongs_to_type").notNull(),
    belongsToId: text("belongs_to_id").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    // Null when a timed rule deleted it.
    deletedBy: uuid("deleted_by").references(() => members.id, {
      onDelete: "set null",
    }),
    deleteReason: text("delete_reason"),
  },
  (t) => [
    check("stored_files_size_positive", sql`${t.size} > 0`),
    check(
      "stored_files_deleted_with_reason",
      sql`(${t.deletedAt} is null) = (${t.deleteReason} is null)`,
    ),
    index("stored_files_belongs_to_idx").on(t.belongsToType, t.belongsToId),
    // The daily sweep looks for uploads never confirmed.
    index("stored_files_unconfirmed_idx")
      .on(t.createdAt)
      .where(sql`${t.confirmedAt} is null and ${t.deletedAt} is null`),
  ],
);

/** Keys the daily check found in R2 with no stored_files row, for the System page. */
export const unrecordedFiles = pgTable("unrecorded_files", {
  key: text("key").primaryKey(),
  bucket: text("bucket").notNull(),
  foundAt: timestamp("found_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
});

/**
 * Who signs in to each outside service the app runs on, as a system admin
 * recorded it on the service's page. Emails only, never a password. No row:
 * not recorded yet.
 */
export const serviceAccounts = pgTable("service_accounts", {
  // The service's address on the Services pages, such as "neon".
  service: text("service").primaryKey(),
  account: text("account").notNull(),
  // Others who can sign in, as typed; may be empty.
  others: text("others").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
});

/**
 * The last answer each outside service gave the Services pages, so a page
 * shows it at once while it asks again, and a service just asked isn't asked
 * again by the next visit. Only answers are kept, never a failure.
 */
export const serviceReadings = pgTable("service_readings", {
  service: text("service").primaryKey(),
  readAt: timestamp("read_at", { withTimezone: true }).notNull(),
  reading: jsonb("reading").notNull(),
});

/**
 * Each nightly backup that reached the backup bucket. The backup
 * workflow inserts the row with psql (.github/workflows/backup.yml); the
 * daily sweep and the System page read the newest.
 */
export const backups = pgTable("backups", {
  // The file's name in the bucket.
  objectKey: text("object_key").primaryKey(),
  finishedAt: timestamp("finished_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * App email: one row per job and recipient, written
 * before Gmail is called and marked sent after, so a retried job sends only
 * to the people it hadn't reached. Also counts today's emails for the System
 * page.
 */
export const emailSends = pgTable(
  "email_sends",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // The outbox work it belongs to, such as "invite-email:<invitation id>".
    jobKey: text("job_key").notNull(),
    // Lowercased, so one person is one row however their address is typed.
    address: text("address").notNull(),
    kind: text("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    // Gmail refused it for being over the daily limit: not tried again
    // before then.
    heldUntil: timestamp("held_until", { withTimezone: true }),
  },
  (t) => [
    unique("email_sends_job_address").on(t.jobKey, t.address),
    index("email_sends_sent_idx")
      .on(t.sentAt)
      .where(sql`${t.sentAt} is not null`),
  ],
);

// Google calendars a member hid in HQ. Only the choice
// is kept, never the calendar's name or events. Disconnecting deletes them.
export const hiddenGoogleCalendars = pgTable(
  "hidden_calendars",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    // Google's id for the calendar, such as "abc123@group.calendar.google.com".
    calendarId: text("calendar_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.calendarId] })],
);

/**
 * A member's choices for adding the events they sign up for to their own
 * Google Calendar. No row means the defaults: adding on, to their main
 * calendar.
 */
export const memberCalendarAdding = pgTable("member_calendar_adding", {
  memberId: uuid("member_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  on: boolean("on").notNull().default(true),
  // Google's id for the calendar copies go to; null for their main one.
  googleCalendarId: text("google_calendar_id"),
  // When HQ found their access had ended. A connection made after it
  // starts adding again.
  stoppedAt: timestamp("stopped_at", { withTimezone: true }),
});

/**
 * Each copy of an event HQ added to a member's own Google Calendar: where it
 * is, under the id made from the event's and the member's. Kept apart from
 * the event, so the copy can still be deleted once the event is gone.
 */
export const memberEventCopies = pgTable(
  "member_event_copies",
  {
    eventId: uuid("event_id").notNull(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    googleCalendarId: text("google_calendar_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.memberId] }),
    index("member_event_copies_member_idx").on(t.memberId),
  ],
);

// Notifications. One row per notification per member,
// made by sendNotification (server/notifications/send.ts). Rows older than 12
// months are deleted by the daily sweep.
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Built from HQ's own ids by whoever sends it, so sending twice makes one.
    key: text("key").notNull().unique(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    // One of NOTIFICATION_CATEGORIES (server/notifications/model.ts), what the
    // Filter panel's "Kind" offers.
    category: text("category").notNull(),
    // What happened, such as "spot-opened".
    kind: text("kind").notNull(),
    // A Lucide icon name in kebab-case.
    icon: text("icon").notNull(),
    // The sentence as pieces, the subject bold: [{ text, bold? }].
    parts: jsonb("parts").notNull(),
    // Where the row goes, or null when it isn't a link.
    href: text("href"),
    // Buttons in the row (NOTIFICATION_ACTIONS), and the one that was used.
    actions: text("actions")
      .array()
      .notNull()
      .default(sql`'{}'`),
    actionDone: text("action_done"),
    // Announcements only: how the row is styled.
    priority: text("priority"),
    bannerTone: text("banner_tone"),
    popup: boolean("popup").notNull().default(false),
    execBoard: boolean("exec_board").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (t) => [
    // The page lists a member's newest first, and the bell counts their unread.
    index("notifications_member_created_idx").on(
      t.memberId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    // The daily sweep deletes the oldest.
    index("notifications_created_idx").on(t.createdAt),
    check(
      "notifications_category",
      sql`${t.category} in ('events', 'attendance', 'tasks', 'money', 'announcements', 'blog', 'members', 'system')`,
    ),
    check(
      "notifications_priority",
      sql`${t.priority} is null or ${t.priority} in ('standard', 'important')`,
    ),
    check(
      "notifications_banner_tone",
      sql`${t.bannerTone} is null or ${t.bannerTone} in ('urgent', 'warning', 'notice')`,
    ),
    check(
      "notifications_action_done_is_listed",
      sql`${t.actionDone} is null or ${t.actionDone} = any(${t.actions})`,
    ),
  ],
);

// A member's push and email choices, only the ones they changed; the rest
// start from the kind's default (server/notifications/kinds.ts).
export const notificationChoices = pgTable(
  "notification_choices",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    // A settings row's id, such as "sign-up".
    kind: text("kind").notNull(),
    channel: text("channel").notNull(),
    enabled: boolean("enabled").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.memberId, t.kind, t.channel] }),
    check(
      "notification_choices_channel",
      sql`${t.channel} in ('push', 'email')`,
    ),
  ],
);

/** When a member last opened the notifications page while looking at it: the bell counts what came after. */
export const notificationSeen = pgTable("notification_seen", {
  memberId: uuid("member_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull(),
});

// When each connected member's calendars were last read for the free-time
// heat map. Used to read a member again only when their
// times are an hour old; disconnecting deletes it with their busy times.
export const memberBusySync = pgTable("member_busy_sync", {
  memberId: uuid("member_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  syncedAt: timestamp("synced_at", { withTimezone: true })
    .notNull()
    .$defaultFn(now),
});

// A member's busy times, start and end only (never a title, place or guest),
// for the next 8 weeks. `calendarId` says which Google calendar it came from,
// so hiding that calendar leaves its times out of the counts at once.
export const memberBusyTimes = pgTable(
  "member_busy_times",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    calendarId: text("calendar_id").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("member_busy_times_member_idx").on(t.memberId, t.startsAt)],
);

/**
 * Where HQ last read a Google account's mailbox for delivery failures,
 * so the next read looks only at what arrived since.
 */
export const mailboxReads = pgTable("mailbox_reads", {
  account: text("account").primaryKey(),
  readUntil: timestamp("read_until", { withTimezone: true }).notNull(),
});

// Requirements and credit. A
// requirement lasts across terms, so a member's all-time progress on
// "Service" adds up one requirement's credit; requirement_terms says which
// terms it's set for. Its name, color, kind, parts and cap are the
// requirement's own. Required amounts per account type and adjustments for
// one member are per term, keyed on requirement_terms.
export const requirements = pgTable(
  "requirements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    // One of lib/requirement-colors.ts's eight.
    color: text("color").notNull(),
    // How it's counted. Credit amounts are in the kind's unit: minutes for
    // "hours", a number for "count" and "counter", events for "percentage".
    kind: text("kind").notNull(),
    // Credit for it then comes only from events.
    handCreditBlocked: boolean("hand_credit_blocked").notNull().default(false),
    // The most credit added by hand that counts in a term, in the kind's
    // unit; null for no cap. Percentage requirements never have one.
    outsideCap: integer("outside_cap"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check(
      "requirements_kind",
      sql`${t.kind} in ('hours', 'count', 'percentage', 'counter')`,
    ),
    check(
      "requirements_color",
      sql`${t.color} in ('blue', 'green', 'purple', 'orange', 'pink', 'yellow', 'red', 'gray')`,
    ),
    check(
      "requirements_cap",
      sql`${t.outsideCap} is null or (${t.outsideCap} >= 0 and ${t.kind} <> 'percentage')`,
    ),
  ],
);

/** A requirement's named parts, such as Chapter, Campus and Community. */
export const requirementParts = pgTable(
  "requirement_parts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requirementId: uuid("requirement_id")
      .notNull()
      .references(() => requirements.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // The order the form lists them in.
    position: integer("position").notNull(),
  },
  (t) => [index("requirement_parts_requirement_idx").on(t.requirementId)],
);

/** The terms a requirement is set for. */
export const requirementTerms = pgTable(
  "requirement_terms",
  {
    requirementId: uuid("requirement_id")
      .notNull()
      .references(() => requirements.id, { onDelete: "cascade" }),
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id),
  },
  (t) => [
    primaryKey({ columns: [t.requirementId, t.termId] }),
    index("requirement_terms_term_idx").on(t.termId),
  ],
);

/**
 * Progress towards a requirement in a term. Progress is
 * added up from these when a page loads, never stored as a total. Credit
 * added by hand has who added it and a note; credit from closing an event, or
 * from a set of linked events, has the event's id.
 */
export const credits = pgTable(
  "credits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requirementId: uuid("requirement_id").notNull(),
    termId: uuid("term_id").notNull(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    // The part it goes to, for a requirement with parts.
    partId: uuid("part_id").references(() => requirementParts.id, {
      onDelete: "set null",
    }),
    // In the requirement's unit (see requirements.kind). May be zero.
    amount: integer("amount").notNull(),
    addedByMemberId: uuid("added_by_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    note: text("note"),
    // Where it came from: "hand", "event" (closing the event) or "linked"
    // (attending every part of a linked set). Reopening an event deletes
    // exactly its own "event" or "linked" rows, never hand credit.
    source: text("source").notNull().default("hand"),
    eventId: uuid("event_id").references((): AnyPgColumn => events.id, {
      onDelete: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check("credits_source", sql`${t.source} in ('hand', 'event', 'linked')`),
    check(
      "credits_source_event",
      sql`(${t.source} = 'hand') = (${t.eventId} is null)`,
    ),
    index("credits_event_idx").on(t.eventId),
    // Credit only for a term the requirement is set for; deleting the
    // requirement deletes its credit.
    foreignKey({
      columns: [t.requirementId, t.termId],
      foreignColumns: [requirementTerms.requirementId, requirementTerms.termId],
    }).onDelete("cascade"),
    check("credits_amount", sql`${t.amount} >= 0`),
    index("credits_requirement_term_idx").on(t.requirementId, t.termId),
    index("credits_member_idx").on(t.memberId),
  ],
);

/**
 * What members of an account type owe for a requirement in a term, in the
 * kind's unit (minutes for hours, a percentage from 0 to 100). A type with no
 * row takes the amount of the type it builds on; with none there either, it
 * doesn't owe the requirement.
 */
export const requirementTargets = pgTable(
  "requirement_targets",
  {
    requirementId: uuid("requirement_id").notNull(),
    termId: uuid("term_id").notNull(),
    accountTypeId: uuid("account_type_id")
      .notNull()
      .references(() => accountTypes.id),
    amount: integer("amount").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.requirementId, t.termId, t.accountTypeId] }),
    foreignKey({
      name: "requirement_targets_requirement_term_fk",
      columns: [t.requirementId, t.termId],
      foreignColumns: [requirementTerms.requirementId, requirementTerms.termId],
    }).onDelete("cascade"),
    check("requirement_targets_amount", sql`${t.amount} >= 0`),
  ],
);

/**
 * One member's own amount for a requirement in a term, in place of their
 * account type's. The reason is for officers who can set requirements only.
 */
export const requirementOverrides = pgTable(
  "requirement_overrides",
  {
    requirementId: uuid("requirement_id").notNull(),
    termId: uuid("term_id").notNull(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    reason: text("reason").notNull(),
    setByMemberId: uuid("set_by_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    setAt: timestamp("set_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.requirementId, t.termId, t.memberId] }),
    foreignKey({
      name: "requirement_overrides_requirement_term_fk",
      columns: [t.requirementId, t.termId],
      foreignColumns: [requirementTerms.requirementId, requirementTerms.termId],
    }).onDelete("cascade"),
    check("requirement_overrides_amount", sql`${t.amount} >= 0`),
  ],
);

/**
 * The fields a profile shows, in the order it shows them. HQ's built-in
 * fields have a `key` and can't be renamed, moved or deleted; the chapter
 * adds its own after them.
 */
export const profileFields = pgTable(
  "profile_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // "phone", "birth-year": which built-in field this is. Null for the
    // chapter's own fields.
    key: text("key").unique(),
    name: text("name").notNull(),
    // "short-text", "paragraph", "date" or "choice".
    kind: text("kind").notNull(),
    // A choice field's options, in order.
    options: jsonb("options").$type<string[]>().notNull().default([]),
    // Who sees it: "everyone", "some" (the audience below), "officers" or
    // "private". The member and officers who manage the roster always do.
    visibility: text("visibility").notNull(),
    audience: jsonb("audience")
      .$type<{
        accountTypeIds: string[];
        groupIds: string[];
        positionIds: string[];
      }>()
      .notNull()
      .default({ accountTypeIds: [], groupIds: [], positionIds: [] }),
    // "chapter": everyone's answer shows to the people above. "member": that's
    // where each member starts, and they choose for their own answer.
    whoDecides: text("who_decides").notNull(),
    // "member-and-officers" (officers who manage the roster), "only-officers",
    // or "nobody" for what only an import fills.
    whoEdits: text("who_edits").notNull(),
    // Onboarding asks new members for it.
    askDuringOnboarding: boolean("ask_during_onboarding")
      .notNull()
      .default(false),
    sortOrder: integer("sort_order").notNull(),
  },
  (t) => [
    check(
      "profile_fields_kind",
      sql`${t.kind} in ('short-text', 'paragraph', 'date', 'choice')`,
    ),
    check(
      "profile_fields_visibility",
      sql`${t.visibility} in ('everyone', 'some', 'officers', 'private')`,
    ),
    check(
      "profile_fields_who_decides",
      sql`${t.whoDecides} in ('chapter', 'member')`,
    ),
    check(
      "profile_fields_who_edits",
      sql`${t.whoEdits} in ('member-and-officers', 'only-officers', 'nobody')`,
    ),
  ],
);

/**
 * A member's answer to a profile field, and who they chose to show it to.
 * The built-in name, pronouns, phone, email and birthday keep their values
 * on members; their rows here hold only the member's choice.
 */
export const profileAnswers = pgTable(
  "profile_answers",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    fieldId: uuid("field_id")
      .notNull()
      .references(() => profileFields.id, { onDelete: "cascade" }),
    value: text("value"),
    // For a field each member decides: "everyone", "some" (the field's
    // audience), "officers" or "private". Null follows the field.
    visibility: text("visibility"),
  },
  (t) => [
    primaryKey({ columns: [t.memberId, t.fieldId] }),
    index("profile_answers_field_idx").on(t.fieldId),
    check(
      "profile_answers_visibility",
      sql`${t.visibility} in ('everyone', 'some', 'officers', 'private')`,
    ),
  ],
);

/**
 * An invitation to join HQ, one per member invited: the member record is made
 * with it. Sending it again replaces the link, so the old one stops working.
 * Accepting is recorded in `acceptedAt`.
 */
export const invitations = pgTable("invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  memberId: uuid("member_id")
    .notNull()
    .unique()
    .references(() => members.id, { onDelete: "cascade" }),
  // SHA-256 of the link's token, never the token itself.
  tokenHash: text("token_hash").notNull().unique(),
  invitedByMemberId: uuid("invited_by_member_id").references(() => members.id, {
    onDelete: "set null",
  }),
  // When the current link was sent, and when it stops working.
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  // Set when a system admin invited them to be an admin: that system admin's
  // name then, in words as the audit log keeps it. Accepting makes them an
  // admin, added by that name. Null for every other invitation.
  adminBySystemAdmin: text("admin_by_system_admin"),
  // Why the current link wasn't sent, when HQ knows. Read only while
  // expires_at is sent_at, which is what marks one as not sent.
  notSentReason: text("not_sent_reason").$type<
    | "removed"
    | "bouncing"
    | "no-email"
    | "expired"
    | "too-late"
    | "held"
    | "not-delivered"
    | "email-changed"
  >(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
});

/** How each officer left the officer table: its columns and rows per page. */
export const officerTableViews = pgTable("officer_table_views", {
  memberId: uuid("member_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  // Column ids in order; null follows the starting columns.
  columns: jsonb("columns").$type<string[]>(),
  // Pixels by column id; null until the officer resizes one.
  widths: jsonb("widths").$type<Record<string, number>>(),
  rowsPerPage: text("rows_per_page"),
});

/**
 * A member's own display choices that follow them to every device, one row
 * per choice. Each name and the shape of its value are listed in code.
 */
export const memberPreferences = pgTable(
  "member_preferences",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    value: jsonb("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.name] })],
);

/** A filter of the member list an officer saved under a name, theirs alone. */
export const savedFilters = pgTable(
  "saved_filters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    filter: jsonb("filter").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    uniqueIndex("saved_filters_name_once").on(
      t.memberId,
      sql`lower(${t.name})`,
    ),
  ],
);

/** A report an officer built and saved. */
export const savedReports = pgTable(
  "saved_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // What each row is about.
    subject: text("subject").notNull(),
    // "current", "all", or a term's id.
    term: text("term").notNull().default("current"),
    columns: jsonb("columns").notNull(),
    filters: jsonb("filters").notNull(),
    view: text("view").notNull().default("table"),
    // A chart's "shows" and "for each" columns.
    chart: jsonb("chart"),
    // Private to its saver until shared with everyone who can view reports.
    shared: boolean("shared").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check(
      "saved_reports_subject",
      sql`${t.subject} in ('members', 'credit', 'events', 'attendance', 'money')`,
    ),
    check("saved_reports_view", sql`${t.view} in ('table', 'bar', 'line')`),
    index("saved_reports_member_idx").on(t.memberId),
  ],
);

// The family tree. A family holds lines; a line is a member with no official
// big and everyone below them through official links, so only who is whose big
// and which family each line is in are stored.

export const families = pgTable(
  "families",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [uniqueIndex("families_name_unique").on(sql`lower(${t.name})`)],
);

export const familyLinks = pgTable(
  "family_links",
  {
    bigId: uuid("big_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    littleId: uuid("little_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    // An unofficial link is drawn, but changes neither family nor line.
    official: boolean("official").notNull().default(true),
    // The order links were made in: a member's line is that of their first
    // official big.
    seq: integer("seq").notNull().generatedAlwaysAsIdentity(),
  },
  (t) => [
    primaryKey({ columns: [t.bigId, t.littleId] }),
    index("family_links_little_idx").on(t.littleId),
    check("family_links_not_self", sql`${t.bigId} <> ${t.littleId}`),
  ],
);

/** The family a line is in, by the member who starts it. No row: No family. */
export const lineFamilies = pgTable("line_families", {
  rootId: uuid("root_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  familyId: uuid("family_id")
    .notNull()
    .references(() => families.id, { onDelete: "cascade" }),
});

/**
 * A PNM class an officer corrected, shown in place of the one imported or
 * worked out. No row means there's no correction, so an import never undoes one.
 */
export const pnmClassCorrections = pgTable("pnm_class_corrections", {
  memberId: uuid("member_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  // Null when the officer said they have no class.
  termId: uuid("term_id").references(() => terms.id),
});

// The day a member's account type last changed part way through a term. No
// row means they've had it since the term's start.
export const memberAccountTypeChanges = pgTable(
  "member_account_type_changes",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id),
    changedOn: date("changed_on", { mode: "string" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.termId] })],
);

// Dated notes on a member's timeline, seen only by officers who manage the
// roster. Never edited: a wrong one is deleted and written again.
export const memberNotes = pgTable(
  "member_notes",
  {
    // Made by the form, so a double submit saves one note.
    id: uuid("id").primaryKey(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    // Null once the officer who wrote it is no longer in HQ.
    authorId: uuid("author_id").references(() => members.id, {
      onDelete: "set null",
    }),
    notedOn: date("noted_on", { mode: "string" }).notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [index("member_notes_member_idx").on(t.memberId)],
);

/** Some of the chapter: account types, groups and positions, any mix. */
export type EventAudience = {
  accountTypeIds: string[];
  groupIds: string[];
  positionIds: string[];
};
/**
 * A chapter calendar: a requirement's, or another kind such as a meetings
 * calendar. Each is a public Google calendar owned by HQ's calendar account.
 * Its color is HQ's own and never sent to Google, where each person picks
 * their own.
 */
export const calendars = pgTable(
  "calendars",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Set for a requirement's calendar, which takes the requirement's name
    // and color and goes when the requirement does.
    requirementId: uuid("requirement_id")
      .unique()
      .references(() => requirements.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // One of lib/requirement-colors.ts's eight.
    color: text("color").notNull(),
    // Google's id for it, once the outbox has made it there.
    googleCalendarId: text("google_calendar_id"),
    // The address of HQ's calendar account that made it there. Null for one from
    // before this was kept.
    googleMadeBy: text("google_made_by"),
    // Since when a calendar for everyone has waited to be public in Google.
    // Null once it is, and for one only some people can see.
    openingSince: timestamp("opening_since", { withTimezone: true }),
    // What stopped the last try to make it public: an event on it that couldn't
    // be readied, or Google. Null when nothing has, or it isn't waiting.
    openingHeldBy: text("opening_held_by", { enum: ["events", "google"] }),
    // Set for a subscribed calendar: a Google calendar someone else owns,
    // which HQ only reads. Null for HQ's own calendars.
    subscribedGoogleId: text("subscribed_google_id").unique(),
    // What Google calls the subscribed calendar.
    googleName: text("google_name"),
    // Whether anyone can open it in Google, as last seen.
    subscribedPublic: boolean("subscribed_public").notNull().default(false),
    // Google's token for reading only what changed since the last read.
    syncToken: text("sync_token"),
    readAt: timestamp("read_at", { withTimezone: true }),
    readFailedAt: timestamp("read_failed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check(
      "calendars_color",
      sql`${t.color} in ('blue', 'green', 'purple', 'orange', 'pink', 'yellow', 'red', 'gray')`,
    ),
    // A requirement's calendar is HQ's own, never a subscribed one.
    check(
      "calendars_subscribed_not_requirement",
      sql`${t.subscribedGoogleId} is null or ${t.requirementId} is null`,
    ),
    // Requirements', chapter and subscribed calendars never share a name.
    uniqueIndex("calendars_name_unique").on(sql`lower(${t.name})`),
  ],
);

/** The calendar view a member used last, for each kind of screen. */
export const memberCalendarViews = pgTable(
  "member_calendar_views",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    // "phone", or "large" for tablets and desktops.
    screen: text("screen").notNull(),
    // "list", "day", "week" (large screens only) or "month".
    view: text("view").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.memberId, t.screen] }),
    check(
      "member_calendar_views_screen",
      sql`${t.screen} in ('phone', 'large')`,
    ),
    check(
      "member_calendar_views_view",
      sql`${t.view} in ('list', 'day', 'week', 'month')`,
    ),
  ],
);

/** A chapter calendar a member hid from their own views. Nothing changes in Google. */
export const hiddenChapterCalendars = pgTable(
  "hidden_chapter_calendars",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => calendars.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.calendarId] })],
);

/**
 * Who can see a chapter calendar: one account type, group, position or member
 * per row. No rows is everyone in the chapter, so when the last position it was
 * for is disabled its row stays, naming nobody. A requirement's calendar never
 * has rows.
 */
export const calendarAudiences = pgTable(
  "calendar_audiences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => calendars.id, { onDelete: "cascade" }),
    accountTypeId: uuid("account_type_id").references(() => accountTypes.id),
    groupId: uuid("group_id").references(() => groups.id),
    positionId: uuid("position_id").references(() => positions.id),
    memberId: uuid("member_id").references(() => members.id, {
      onDelete: "cascade",
    }),
    // Its last target was a position that's been disabled. The calendar is for
    // nobody until someone chooses again: with no rows it would be for everyone.
    nobody: boolean("nobody").notNull().default(false),
  },
  (t) => [
    check(
      "calendar_audiences_one",
      sql`num_nonnulls(${t.accountTypeId}, ${t.groupId}, ${t.positionId}, ${t.memberId}) = case when ${t.nobody} then 0 else 1 end`,
    ),
    index("calendar_audiences_calendar_idx").on(t.calendarId),
  ],
);

/**
 * Who can edit a calendar: create, change, cancel and delete every event on
 * it, and give others edit access, like sharing a Google calendar. Positions
 * are the usual choice, so access follows an officer handover. "Edit all
 * calendars" covers every calendar without a row.
 */
export const calendarEditors = pgTable(
  "calendar_editors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => calendars.id, { onDelete: "cascade" }),
    // Roles are deleted for good, so their rows go with them.
    roleId: uuid("role_id").references(() => roles.id, { onDelete: "cascade" }),
    groupId: uuid("group_id").references(() => groups.id),
    positionId: uuid("position_id").references(() => positions.id),
    memberId: uuid("member_id").references(() => members.id, {
      onDelete: "cascade",
    }),
  },
  (t) => [
    check(
      "calendar_editors_one",
      sql`num_nonnulls(${t.roleId}, ${t.groupId}, ${t.positionId}, ${t.memberId}) = 1`,
    ),
    index("calendar_editors_calendar_idx").on(t.calendarId),
  ],
);

/**
 * Who can suggest events on a calendar, for its editors to approve: whole
 * kinds of member, never single people. Only used while the chapter has
 * suggesting on.
 */
export const calendarSuggesters = pgTable(
  "calendar_suggesters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => calendars.id, { onDelete: "cascade" }),
    accountTypeId: uuid("account_type_id").references(() => accountTypes.id, {
      onDelete: "cascade",
    }),
    groupId: uuid("group_id").references(() => groups.id, {
      onDelete: "cascade",
    }),
    positionId: uuid("position_id").references(() => positions.id, {
      onDelete: "cascade",
    }),
  },
  (t) => [
    check(
      "calendar_suggesters_one",
      sql`num_nonnulls(${t.accountTypeId}, ${t.groupId}, ${t.positionId}) = 1`,
    ),
    uniqueIndex("calendar_suggesters_who").on(
      t.calendarId,
      sql`coalesce(${t.accountTypeId}, ${t.groupId}, ${t.positionId})`,
    ),
  ],
);

/**
 * HQ's read-only copy of a subscribed calendar's events, from 30 days back to
 * 6 months ahead, replaced as Google's copy changes.
 */
export const subscribedCalendarEvents = pgTable(
  "subscribed_calendar_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => calendars.id, { onDelete: "cascade" }),
    googleEventId: text("google_event_id").notNull(),
    // Null for an untitled event, or when the calendar shares only free and
    // busy times.
    title: text("title"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    allDay: boolean("all_day").notNull().default(false),
    location: text("location"),
    // Sanitised HTML (lib/rich-text.ts).
    description: text("description"),
    // The event's page in Google Calendar.
    htmlLink: text("html_link"),
  },
  (t) => [
    unique("subscribed_calendar_events_once").on(t.calendarId, t.googleEventId),
    index("subscribed_calendar_events_calendar_idx").on(
      t.calendarId,
      t.startsAt,
    ),
  ],
);

/** Where an event happens: a place or address as typed, or a call link, with an optional note. */
export type EventLocation = { text: string; note: string | null };

/**
 * How a repeating event repeats. Every date of the series is an event of its
 * own (events.seriesId), made when the series is, because every series ends.
 */
export const eventSeries = pgTable("event_series", {
  id: uuid("id").primaryKey().defaultRandom(),
  repeat: jsonb("repeat").$type<Repeat>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
});

/**
 * Linked events: parts of one activity (events.linkId). A member gets each
 * part's credit only once they attended every part.
 */
export const eventLinks = pgTable("event_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name"),
  createdByMemberId: uuid("created_by_member_id").references(() => members.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
});

/**
 * A chapter event. Times are stored in UTC; an all-day event runs from the
 * chapter's midnight on its first date to midnight after its last. Its
 * credit, chairs and sign-ups are in the tables below.
 */
export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    allDay: boolean("all_day").notNull().default(false),
    // In the form's order.
    locations: jsonb("locations")
      .$type<EventLocation[]>()
      .notNull()
      .default([]),
    // Sanitised HTML (lib/rich-text.ts); images are stored files by id.
    description: text("description").notNull().default(""),
    // Who can see it and who can sign up: the account types, groups and
    // positions chosen, any mix. Null is everyone in the chapter, and
    // everyone who can see it.
    whoCanSee: jsonb("who_can_see").$type<EventAudience>(),
    whoCanSignUp: jsonb("who_can_sign_up").$type<EventAudience>(),
    organiserMemberId: uuid("organiser_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    // How many members may volunteer to chair; null when they can't.
    volunteerChairs: smallint("volunteer_chairs"),
    // Optional sign-up rules, kept from the form.
    attendanceLimit: integer("attendance_limit"),
    signUpsOpenAt: timestamp("sign_ups_open_at", { withTimezone: true }),
    signUpsLockAt: timestamp("sign_ups_lock_at", { withTimezone: true }),
    // When its reminder goes out. The evening before is 6 PM the day before,
    // or 2 hours before for an event made less than a day ahead.
    reminder: text("reminder").notNull().default("evening-before"),
    // Null until the event is closed. A closed event takes no more attendance.
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedByMemberId: uuid("closed_by_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    // Credit counts from approval. Closing that needs no second approval sets
    // the time with closed_at and no approver; otherwise someone other than
    // the closer approves. Null until then.
    closeApprovedAt: timestamp("close_approved_at", { withTimezone: true }),
    closeApprovedByMemberId: uuid("close_approved_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    // When check-in opens and closes, relative to the event's times
    // (lib/check-in-times.ts), so moving the event moves check-in too.
    checkInOpens: text("check_in_opens").notNull().default("30-before-start"),
    checkInCloses: text("check_in_closes").notNull().default("halfway"),
    // Whether members can check in by typing the code shown at the event,
    // with no location check. The form starts it on for an online-only event.
    offersTypedCode: boolean("offers_typed_code").notNull().default(false),
    // Signs the event's check-in codes. Secret: never sent to a browser.
    checkInKey: text("check_in_key")
      .notNull()
      .default(
        sql`encode(sha256((gen_random_uuid()::text || gen_random_uuid()::text)::bytea), 'hex')`,
      ),
    // Where the organiser's check-in screen was when it opened: the point
    // members must be near to check in with the code.
    checkInLatitude: doublePrecision("check_in_latitude"),
    checkInLongitude: doublePrecision("check_in_longitude"),
    // The calendar its organiser put it on; null for its main requirement's.
    // Deleting that calendar moves it back to the main requirement's.
    calendarId: uuid("calendar_id").references(() => calendars.id, {
      onDelete: "set null",
    }),
    // It has been on a calendar only some people can see, so it stays off
    // public Google calendars until someone opens it to everyone themselves.
    keepOffPublic: boolean("keep_off_public").notNull().default(false),
    createdByMemberId: uuid("created_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    // The series this date belongs to; null for an event that doesn't repeat.
    seriesId: uuid("series_id").references(() => eventSeries.id, {
      onDelete: "set null",
    }),
    // A date of a series that was changed on its own.
    changedAlone: boolean("changed_alone").notNull().default(false),
    // The linked set it's a part of, if any.
    linkId: uuid("link_id").references(() => eventLinks.id, {
      onDelete: "set null",
    }),
    // When guests' answers were last read from the Google event.
    guestAnswersReadAt: timestamp("guest_answers_read_at", {
      withTimezone: true,
    }),
    // A cancelled event stays, marked, with who cancelled it and what they
    // told everyone; it never counts toward progress. All null until then.
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledByMemberId: uuid("cancelled_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    cancelMessage: text("cancel_message"),
    // An event suggested by a member who can't edit its calendar: 'waiting'
    // until one of the calendar's editors decides, then null (approved, an
    // ordinary event) or 'declined'. While it's set, only the suggester and
    // those editors see the event, and it counts nowhere.
    suggestedByMemberId: uuid("suggested_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    suggestionState: text("suggestion_state"),
    suggestionDecidedByMemberId: uuid(
      "suggestion_decided_by_member_id",
    ).references(() => members.id, { onDelete: "set null" }),
    suggestionDecidedAt: timestamp("suggestion_decided_at", {
      withTimezone: true,
    }),
    // What the editor who declined it told the suggester, if anything.
    // Submitting it again clears this and who decided when.
    suggestionDeclineReason: text("suggestion_decline_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check("events_times", sql`${t.endsAt} > ${t.startsAt}`),
    check(
      "events_volunteer_chairs",
      sql`${t.volunteerChairs} is null or ${t.volunteerChairs} > 0`,
    ),
    check(
      "events_check_in_opens",
      sql`${t.checkInOpens} in ('30-before-start', 'at-start')`,
    ),
    check(
      "events_check_in_closes",
      sql`${t.checkInCloses} in ('at-start', '10-after-start', '20-after-start', '30-after-start', '1h-after-start', 'halfway', '1h-before-end', '30-before-end', '10-before-end', 'at-end')`,
    ),
    check(
      "events_attendance_limit",
      sql`${t.attendanceLimit} is null or ${t.attendanceLimit} > 0`,
    ),
    check(
      "events_reminder",
      sql`${t.reminder} in ('none', 'evening-before', '24-hours-before', '2-hours-before')`,
    ),
    check(
      "events_close_approved_when_closed",
      sql`${t.closeApprovedAt} is null or ${t.closedAt} is not null`,
    ),
    check(
      "events_close_approver_has_time",
      sql`${t.closeApprovedByMemberId} is null or ${t.closeApprovedAt} is not null`,
    ),
    check(
      "events_close_approver_not_closer",
      sql`${t.closeApprovedByMemberId} is null or ${t.closeApprovedByMemberId} is distinct from ${t.closedByMemberId}`,
    ),
    check(
      "events_suggestion_state",
      sql`${t.suggestionState} is null or ${t.suggestionState} in ('waiting', 'declined')`,
    ),
    index("events_starts_at_idx").on(t.startsAt),
    index("events_series_idx").on(t.seriesId),
    index("events_link_idx").on(t.linkId),
    // The closing queue: ended events nobody has closed.
    index("events_waiting_to_close_idx")
      .on(t.endsAt)
      .where(sql`${t.closedAt} is null and ${t.cancelledAt} is null`),
  ],
);

/**
 * A new event its maker saved to finish later. Only the maker sees it, and it
 * is never a row of `events`, so nothing members see can show it. Its id is the
 * id the event will have, which the pictures and files added to it belong to
 * while it is a draft. Publishing makes the event and deletes the draft.
 */
export const eventDrafts = pgTable(
  "event_drafts",
  {
    id: uuid("id").primaryKey(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    // What the event form held, as the form reads it back.
    form: jsonb("form").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [index("event_drafts_member_idx").on(t.memberId, t.updatedAt)],
);

/**
 * Which Google calendar holds an event's copy, once the outbox has sent it.
 * Kept apart from the event, so a copy can still be deleted once the event
 * is gone from HQ.
 */
export const googleEventCopies = pgTable("google_event_copies", {
  eventId: uuid("event_id").primaryKey(),
  googleCalendarId: text("google_calendar_id").notNull(),
  // What HQ last sent, guest list included, and the details Google answered it
  // with, as hashes. Google can tidy a description, so its text alone doesn't
  // say whether a copy is up to date. Null until a write is confirmed.
  sentHash: text("sent_hash"),
  returnedHash: text("returned_hash"),
});

/**
 * Where else in Google a copy of an event may be: noted before HQ writes one
 * and deleted once Google has said it's there, so a copy whose answer never
 * came is still found.
 */
export const googleCopyWrites = pgTable(
  "google_copy_writes",
  {
    eventId: uuid("event_id").notNull(),
    googleCalendarId: text("google_calendar_id").notNull(),
    // Google may still be carrying the write out until then. Null once it has
    // answered.
    sendingUntil: timestamp("sending_until", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.googleCalendarId] })],
);

/**
 * The Google calendars HQ made that Google can't find: since when, and on how
 * many days it said so, until the daily check finds it or it's made again.
 */
export const googleCalendarsMissing = pgTable("google_calendars_missing", {
  googleCalendarId: text("google_calendar_id").primaryKey(),
  since: timestamp("since", { withTimezone: true }).notNull(),
  days: smallint("days").notNull(),
  lastOn: date("last_on").notNull(),
});

/**
 * What an event gives: for attending, extra for running it (the organiser
 * and chairs), and for driving. The first attending row is the main
 * requirement. Amounts are in the requirement's unit (see requirements.kind).
 */
export const eventCredits = pgTable(
  "event_credits",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    // The row's place in its list; 0 in "attending" is the main requirement.
    position: smallint("position").notNull(),
    requirementId: uuid("requirement_id")
      .notNull()
      .references(() => requirements.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.kind, t.position] }),
    check(
      "event_credits_kind",
      sql`${t.kind} in ('attending', 'running', 'driving')`,
    ),
    check("event_credits_amount", sql`${t.amount} >= 0`),
    index("event_credits_requirement_idx").on(t.requirementId),
  ],
);

/** An event's chairs, named by the organiser or volunteered. */
export const eventChairs = pgTable(
  "event_chairs",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    volunteered: boolean("volunteered").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.memberId] }),
    index("event_chairs_member_idx").on(t.memberId),
  ],
);

/**
 * Extra credit the organiser gives chosen chairs, in the requirement's unit,
 * when the chapter turns chair credit on. Written to credits when the event
 * closes; removing the chair removes theirs.
 */
export const eventChairCredits = pgTable(
  "event_chair_credits",
  {
    eventId: uuid("event_id").notNull(),
    memberId: uuid("member_id").notNull(),
    requirementId: uuid("requirement_id")
      .notNull()
      .references(() => requirements.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.memberId, t.requirementId] }),
    foreignKey({
      name: "event_chair_credits_chair_fk",
      columns: [t.eventId, t.memberId],
      foreignColumns: [eventChairs.eventId, eventChairs.memberId],
    }).onDelete("cascade"),
    check("event_chair_credits_amount", sql`${t.amount} > 0`),
    index("event_chair_credits_requirement_idx").on(t.requirementId),
  ],
);

/**
 * Members on an event's sign-up list. Nobody is ever taken off it: cancelling
 * marks the row, and signing up again clears the mark.
 */
export const eventSignUps = pgTable(
  "event_sign_ups",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    note: text("note"),
    // Who reads the note: false is the organiser and chairs only, true is
    // everyone signed up as well.
    noteForEveryone: boolean("note_for_everyone").notNull().default(false),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.memberId] }),
    index("event_sign_ups_member_idx").on(t.memberId),
  ],
);

/**
 * Who checked in to an event, once each: with the organiser's code ("qr"),
 * by typing the code at an online event ("typed"), with a photo ("photo"),
 * or checked in by the organiser, a chair or a closer ("hand").
 */
export const eventCheckIns = pgTable(
  "event_check_ins",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    method: text("method").notNull(),
    at: timestamp("at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    // Who checked them in by hand; null for their own check-in, or once that
    // person is no longer in HQ.
    byMemberId: uuid("by_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    // The photo a "photo" check-in was made with. Closing the event deletes
    // the stored file; its row, and this id, stay.
    photoFileId: uuid("photo_file_id").references(() => storedFiles.id),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.memberId] }),
    check(
      "event_check_ins_method",
      sql`${t.method} in ('qr', 'hand', 'photo', 'typed')`,
    ),
    check(
      "event_check_ins_photo",
      sql`(${t.method} = 'photo') = (${t.photoFileId} is not null)`,
    ),
    index("event_check_ins_member_idx").on(t.memberId),
  ],
);

/** A member driving to an event, with seats for riders. One car per driver. */
export const eventCars = pgTable(
  "event_cars",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    driverId: uuid("driver_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    seats: smallint("seats").notNull(),
    leavingFrom: text("leaving_from"),
    // Minutes after midnight on the chapter's clock.
    leavingAt: smallint("leaving_at"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.driverId] }),
    check("event_cars_seats", sql`${t.seats} between 1 and 20`),
    check(
      "event_cars_leaving_at",
      sql`${t.leavingAt} is null or ${t.leavingAt} between 0 and 1439`,
    ),
  ],
);

/**
 * A member's seat in a car, one per event. When the driver stops, the row
 * keeps who stopped (and no car) until the member takes another seat, so
 * their carpools page can say why they have none.
 */
export const eventCarRiders = pgTable(
  "event_car_riders",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    driverId: uuid("driver_id"),
    droppedById: uuid("dropped_by_id").references(() => members.id, {
      onDelete: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.memberId] }),
    foreignKey({
      columns: [t.eventId, t.driverId],
      foreignColumns: [eventCars.eventId, eventCars.driverId],
    }).onDelete("cascade"),
    check(
      "event_car_riders_seat_or_dropped",
      sql`(${t.driverId} is null) <> (${t.droppedById} is null)`,
    ),
  ],
);

/**
 * What a member on an event's list says they did, waiting for the closer: a
 * short summary, or the times they arrived and left ("14:15", on the clock in
 * the chapter's time zone). One row per member, holding only the latest
 * version. It never gives credit by itself.
 */
export const eventAttendance = pgTable(
  "event_attendance",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    summary: text("summary"),
    arrived: text("arrived"),
    left: text("left_at"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.memberId] }),
    index("event_attendance_member_idx").on(t.memberId),
    check(
      "event_attendance_one_kind",
      sql`(${t.summary} is not null and ${t.arrived} is null and ${t.left} is null) or (${t.summary} is null and ${t.arrived} is not null and ${t.left} is not null)`,
    ),
  ],
);

/**
 * The closer's decision on whether a member attended: the one record of who
 * attended, which reports, progress and the member's own views read. Saved as
 * the closer works, so closing again after reopening starts from them.
 */
export const eventAttendanceDecisions = pgTable(
  "event_attendance_decisions",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    decision: text("decision").notNull(),
    // Null gives the event's own amounts; otherwise the amount for each
    // event_credits row, keyed "<kind>:<position>".
    amounts: jsonb("amounts").$type<Record<string, number>>(),
    // Whether they drove, for the event's driving credit.
    drove: boolean("drove").notNull().default(false),
    decidedByMemberId: uuid("decided_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    decidedAt: timestamp("decided_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.memberId] }),
    check(
      "event_attendance_decisions_decision",
      sql`${t.decision} in ('approved', 'rejected', 'excused')`,
    ),
    index("event_attendance_decisions_member_idx").on(t.memberId),
  ],
);

/**
 * A guest an organiser added to an event: someone outside the chapter, by
 * name, with an email when Google should invite them. Guests never get credit.
 */
export const eventGuests = pgTable(
  "event_guests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email"),
    // Their answer to the invitation, as Google last reported it or as the
    // organiser set it.
    answer: text("answer").notNull().default("needs-action"),
    answerReadAt: timestamp("answer_read_at", { withTimezone: true }),
    addedByMemberId: uuid("added_by_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check(
      "event_guests_answer",
      sql`${t.answer} in ('needs-action', 'yes', 'no', 'maybe')`,
    ),
    uniqueIndex("event_guests_email_once")
      .on(t.eventId, sql`lower(${t.email})`)
      .where(sql`${t.email} is not null`),
    index("event_guests_event_idx").on(t.eventId),
  ],
);

/**
 * A member waiting for a spot at a full event, in the order they joined. A
 * member who asked first is offered an opened spot and holds it until
 * holdUntil.
 */
export const eventWaitlist = pgTable(
  "event_waitlist",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    askFirst: boolean("ask_first").notNull().default(false),
    offeredAt: timestamp("offered_at", { withTimezone: true }),
    holdUntil: timestamp("hold_until", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.memberId] }),
    index("event_waitlist_order_idx").on(t.eventId, t.joinedAt),
  ],
);

/**
 * An event's meeting minutes: a Google Doc anyone with the link can open,
 * checked like shared files. HQ keeps the link, never the document.
 */
export const eventMinutes = pgTable("event_minutes", {
  eventId: uuid("event_id")
    .primaryKey()
    .references(() => events.id, { onDelete: "cascade" }),
  driveFileId: text("drive_file_id").notNull(),
  resourceKey: text("resource_key"),
  url: text("url").notNull(),
  name: text("name").notNull(),
  // The Doc's modified time in Drive, so the daily check can tell it changed.
  fileModifiedAt: timestamp("file_modified_at", { withTimezone: true }),
  linkedByMemberId: uuid("linked_by_member_id").references(() => members.id, {
    onDelete: "set null",
  }),
  linkedAt: timestamp("linked_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
  // Set while the daily check finds it no longer opens for anyone.
  unavailableAt: timestamp("unavailable_at", { withTimezone: true }),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
});

/**
 * What HQ read from a pasted link, kept so the same link isn't read again
 * for a while. Only the preview's few fields, never the page; a null
 * preview means the link has nothing to show.
 */
export const linkPreviews = pgTable("link_previews", {
  url: text("url").primaryKey(),
  preview: jsonb("preview").$type<LinkPreview>(),
  readAt: timestamp("read_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
  // When HQ last found the link opens for anyone, signed in to nothing.
  opensCheckedAt: timestamp("opens_checked_at", { withTimezone: true }),
});

/**
 * Each time a member's paste or file link made HQ read a link, so each
 * member's reads can be limited. Rows older than the limit's window are
 * deleted as new ones are added.
 */
export const linkReads = pgTable(
  "link_reads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [index("link_reads_member_idx").on(t.memberId, t.readAt)],
);

/**
 * A folder in Shared files, inside another or at the top (no parent).
 * Removing one takes what's in it out of Shared files; Drive is untouched.
 */
export const sharedFileFolders = pgTable(
  "shared_file_folders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    parentId: uuid("parent_id").references(
      (): AnyPgColumn => sharedFileFolders.id,
      { onDelete: "cascade" },
    ),
    name: text("name").notNull(),
    // Its address: /files/<slug>.
    slug: text("slug").notNull().unique(),
    // Starred for every member by an officer, and when.
    starredForEveryoneByMemberId: uuid(
      "starred_for_everyone_by_member_id",
    ).references(() => members.id, { onDelete: "set null" }),
    starredForEveryoneAt: timestamp("starred_for_everyone_at", {
      withTimezone: true,
    }),
    createdByMemberId: uuid("created_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    // No two folders in one place share a name. The top level has no
    // parent, so it's compared as the all-zero id.
    uniqueIndex("shared_file_folders_name_in_place").on(
      sql`coalesce(${t.parentId}, '00000000-0000-0000-0000-000000000000')`,
      sql`lower(${t.name})`,
    ),
  ],
);

/**
 * A file in Shared files: a link to a Drive file, or to any page or file
 * somewhere else, that anyone can open. HQ keeps only what it needs to list
 * and open it, never the file itself or any Google permission.
 */
export const sharedFiles = pgTable(
  "shared_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // What makes two links the same file: a Drive file's id, else the address
    // without its #fragment. A file is in the list once.
    key: text("key").notNull().unique(),
    // Where it opens.
    url: text("url").notNull(),
    // Its name in HQ, which the officer may change from the title.
    name: text("name").notNull(),
    // What the page or file called itself when it was added.
    title: text("title").notNull(),
    // One of FILE_KINDS (server/shared-files/kinds.ts).
    kind: text("kind").notNull(),
    // The address's host without "www.", such as "drive.google.com".
    site: text("site").notNull(),
    // For a Drive file: its id and resource key, and its dates in Drive.
    driveFileId: text("drive_file_id"),
    resourceKey: text("resource_key"),
    fileCreatedAt: timestamp("file_created_at", { withTimezone: true }),
    fileModifiedAt: timestamp("file_modified_at", { withTimezone: true }),
    addedByMemberId: uuid("added_by_member_id")
      .notNull()
      .references(() => members.id),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    // When the adder's group of files that are told of together began, and
    // when this one was; null for a file added before grouping.
    noticeGroupAt: timestamp("notice_group_at", { withTimezone: true }),
    announcedAt: timestamp("announced_at", { withTimezone: true }),
    // HQ's picture of a PDF's first page.
    thumbnailFileId: uuid("thumbnail_file_id").references(() => storedFiles.id),
    // Set while the daily check finds it no longer opens for anyone.
    unavailableAt: timestamp("unavailable_at", { withTimezone: true }),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    // HQ made it in Drive, so it can upload a new version of it.
    uploaded: boolean("uploaded").notNull().default(false),
    // Its address: /files?file=<slug>.
    slug: text("slug").unique(),
    // Null at the top level.
    folderId: uuid("folder_id").references(() => sharedFileFolders.id, {
      onDelete: "cascade",
    }),
    // Starred for every member by an officer, and when.
    starredForEveryoneByMemberId: uuid(
      "starred_for_everyone_by_member_id",
    ).references(() => members.id, { onDelete: "set null" }),
    starredForEveryoneAt: timestamp("starred_for_everyone_at", {
      withTimezone: true,
    }),
  },
  (t) => [
    index("shared_files_added_idx").on(t.addedAt),
    index("shared_files_folder_idx").on(t.folderId),
  ],
);

/** A file or folder a member starred for themself. */
export const sharedFileStars = pgTable(
  "shared_file_stars",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    fileId: uuid("file_id").references(() => sharedFiles.id, {
      onDelete: "cascade",
    }),
    folderId: uuid("folder_id").references(() => sharedFileFolders.id, {
      onDelete: "cascade",
    }),
  },
  (t) => [
    check(
      "shared_file_stars_one",
      sql`num_nonnulls(${t.fileId}, ${t.folderId}) = 1`,
    ),
    uniqueIndex("shared_file_stars_file_once")
      .on(t.memberId, t.fileId)
      .where(sql`${t.fileId} is not null`),
    uniqueIndex("shared_file_stars_folder_once")
      .on(t.memberId, t.folderId)
      .where(sql`${t.folderId} is not null`),
  ],
);

// Money. Every amount is US dollars in whole cents, so nothing is lost to
// rounding. HQ never records more paid than a member owes, so there's no
// credit: the actions refuse anything that would leave one.

/** A term's dues: when they're due. Their amounts are in dues_amounts. */
export const duesTerms = pgTable("dues_terms", {
  termId: uuid("term_id")
    .primaryKey()
    .references(() => terms.id),
  dueOn: date("due_on", { mode: "string" }).notNull(),
  // When they were first set: the date a member's history shows the charge.
  setAt: timestamp("set_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
});

/**
 * What each member of an account type owes for a term's dues. An account type
 * without a row takes the amount of the type it builds on; with none there
 * either, it doesn't pay dues that term. Zero: it has dues, of $0.
 */
export const duesAmounts = pgTable(
  "dues_amounts",
  {
    termId: uuid("term_id")
      .notNull()
      .references(() => duesTerms.termId, { onDelete: "cascade" }),
    accountTypeId: uuid("account_type_id")
      .notNull()
      .references(() => accountTypes.id),
    cents: integer("cents").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.termId, t.accountTypeId] }),
    check("dues_amounts_cents", sql`${t.cents} >= 0`),
  ],
);

/** A one-off fee, added to one or more members (member_fees). */
export const fees = pgTable(
  "fees",
  {
    // The form's idempotency key, so a double submit adds one fee.
    id: uuid("id").primaryKey(),
    // The term it was added in, for the Dues and fees tab.
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id),
    name: text("name").notNull(),
    // Null: due as soon as it's added.
    dueOn: date("due_on", { mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [index("fees_term_idx").on(t.termId)],
);

/** A member who owes a fee, and how much: it can differ from member to member. */
export const memberFees = pgTable(
  "member_fees",
  {
    feeId: uuid("fee_id")
      .notNull()
      .references(() => fees.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    cents: integer("cents").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.feeId, t.memberId] }),
    index("member_fees_member_idx").on(t.memberId),
    check("member_fees_cents", sql`${t.cents} > 0`),
  ],
);

/**
 * A payment the Treasurer recorded, made outside HQ (cash, Venmo, a check),
 * toward one of the member's charges.
 */
export const duesPayments = pgTable(
  "dues_payments",
  {
    // The form's idempotency key, so a double submit records one payment.
    id: uuid("id").primaryKey(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    cents: integer("cents").notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    // Seen by the member too.
    note: text("note"),
    recordedByMemberId: uuid("recorded_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    // The one charge it's for: a term's dues, one fee or one late fee, which
    // can't be removed while a payment is for it. Payments recorded before
    // payments named their charge were split onto the charges they paid; a
    // member who was never charged anything keeps theirs with none.
    duesTermId: uuid("dues_term_id").references(() => duesTerms.termId),
    feeId: uuid("fee_id"),
    lateFeeTermId: uuid("late_fee_term_id"),
  },
  (t) => [
    index("dues_payments_member_idx").on(t.memberId),
    check("dues_payments_cents", sql`${t.cents} > 0`),
    check(
      "dues_payments_one_charge",
      sql`num_nonnulls(${t.duesTermId}, ${t.feeId}, ${t.lateFeeTermId}) = 1`,
    ),
    // A fee or late fee this member owes, not another member's.
    foreignKey({
      name: "dues_payments_fee_fk",
      columns: [t.feeId, t.memberId],
      foreignColumns: [memberFees.feeId, memberFees.memberId],
    }),
    foreignKey({
      name: "dues_payments_late_fee_fk",
      columns: [t.memberId, t.lateFeeTermId],
      foreignColumns: [lateFees.memberId, lateFees.termId],
    }),
  ],
);

/** Something the chapter sells in its store, picked up from the Treasurer. */
export const storeItems = pgTable("store_items", {
  // The form's idempotency key, so a double submit makes one item.
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  photoFileId: uuid("photo_file_id").references(() => storedFiles.id, {
    onDelete: "set null",
  }),
  // Hidden items show only to the Treasurer and can't be ordered.
  hidden: boolean("hidden").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
});

/** An item's sizes and their prices, in the order the Treasurer listed them. */
export const storeItemSizes = pgTable(
  "store_item_sizes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => storeItems.id, { onDelete: "cascade" }),
    // "" for an item with one size only.
    size: text("size").notNull(),
    priceCents: integer("price_cents").notNull(),
    position: smallint("position").notNull(),
  },
  (t) => [
    unique("store_item_sizes_item_size").on(t.itemId, t.size),
    check("store_item_sizes_price", sql`${t.priceCents} > 0`),
  ],
);

export const STORE_ORDER_STATUSES = ["not-paid", "paid", "picked-up"] as const;
export type StoreOrderStatus = (typeof STORE_ORDER_STATUSES)[number];

/**
 * A member's order. Paid for outside HQ; the Treasurer marks it paid, then
 * picked up. The item's name, size and price are copied in, so changing the
 * item later never changes what was ordered.
 */
export const storeOrders = pgTable(
  "store_orders",
  {
    // The form's idempotency key, so a double submit places one order.
    id: uuid("id").primaryKey(),
    // What the member writes in their payment's note to match it.
    number: integer("number")
      .notNull()
      .unique()
      .generatedAlwaysAsIdentity({ startWith: 1001 }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    // An item with orders is hidden, never deleted.
    itemId: uuid("item_id")
      .notNull()
      .references(() => storeItems.id),
    itemName: text("item_name").notNull(),
    size: text("size").notNull(),
    quantity: smallint("quantity").notNull(),
    totalCents: integer("total_cents").notNull(),
    status: text("status", { enum: STORE_ORDER_STATUSES })
      .notNull()
      .default("not-paid"),
    orderedAt: timestamp("ordered_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    pickedUpAt: timestamp("picked_up_at", { withTimezone: true }),
  },
  (t) => [
    index("store_orders_member_idx").on(t.memberId),
    index("store_orders_item_idx").on(t.itemId),
    check("store_orders_quantity", sql`${t.quantity} > 0`),
    check("store_orders_total", sql`${t.totalCents} > 0`),
    check(
      "store_orders_status",
      sql`${t.status} in ('not-paid', 'paid', 'picked-up')`,
    ),
  ],
);

/**
 * Files on an event: flyers, documents and photos uploaded to HQ's storage,
 * or links HQ checked anyone can open. A link keeps only its address and what
 * HQ read about it.
 */
export const eventFiles = pgTable(
  "event_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    storedFileId: uuid("stored_file_id").references(() => storedFiles.id),
    url: text("url"),
    // The upload's file name, or the title HQ read from the link.
    name: text("name").notNull(),
    // A link's site, as HQ read it.
    site: text("site"),
    // An image added from the event page once the event started.
    photo: boolean("photo").notNull().default(false),
    addedBy: uuid("added_by").references(() => members.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check(
      "event_files_upload_or_link",
      sql`(${t.storedFileId} is null) <> (${t.url} is null)`,
    ),
    index("event_files_event_idx").on(t.eventId),
  ],
);

/**
 * A member's own dues for a term, set by a money officer in place of what
 * their account type pays (the chapter agreed to lower them), and why. It
 * stays when the account type's dues change later; putting them back removes
 * it. Changing them again replaces it, and the audit log keeps each change.
 */
export const memberDues = pgTable(
  "member_dues",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id),
    // Zero: they owe no dues that term.
    cents: integer("cents").notNull(),
    // Why, for money officers only: nothing sent to anyone else, the member
    // included, carries it.
    note: text("note").notNull(),
    changedByMemberId: uuid("changed_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    changedAt: timestamp("changed_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.memberId, t.termId] }),
    check("member_dues_cents", sql`${t.cents} >= 0`),
  ],
);

/**
 * Something officers ask members to do in a term, such as signing a waiver.
 * Whether it's closed is worked out from its dates when it's read: it closes
 * on the later of its due date and its term's last day.
 */
export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    instructions: text("instructions").notNull().default(""),
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    // How it's done: "tick", each member marks it done; "form", an approved
    // form; "dues", HQ ticks it off once their dues are covered;
    // "transition", a position's handover between terms.
    how: text("how").notNull().default("tick"),
    // The term whose dues a "dues" task is for: one dues task per term.
    duesTermId: uuid("dues_term_id")
      .unique()
      .references(() => terms.id),
    // When a form's uploads are deleted: once the answers are approved, or
    // when the task closes.
    deleteUploads: text("delete_uploads").notNull().default("after-approval"),
    // The one person who approves a form's answers.
    approverMemberId: uuid("approver_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    createdByMemberId: uuid("created_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check("tasks_how", sql`${t.how} in ('tick', 'form', 'dues', 'transition')`),
    check(
      "tasks_delete_uploads",
      sql`${t.deleteUploads} in ('after-approval', 'when-task-closes')`,
    ),
    index("tasks_term_idx").on(t.termId),
  ],
);

/**
 * Who a task is for: one account type, group, position or member per row,
 * each read as of the task's term whenever the task is read, so someone who
 * joins a group later gets the task too.
 */
export const taskAudiences = pgTable(
  "task_audiences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    accountTypeId: uuid("account_type_id").references(() => accountTypes.id),
    groupId: uuid("group_id").references(() => groups.id),
    positionId: uuid("position_id").references(() => positions.id),
    memberId: uuid("member_id").references(() => members.id, {
      onDelete: "cascade",
    }),
  },
  (t) => [
    check(
      "task_audiences_one",
      sql`num_nonnulls(${t.accountTypeId}, ${t.groupId}, ${t.positionId}, ${t.memberId}) = 1`,
    ),
    index("task_audiences_task_idx").on(t.taskId),
  ],
);

/** A member marked a task done. Unticking it deletes the row. */
export const taskCompletions = pgTable(
  "task_completions",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    doneAt: timestamp("done_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.memberId] }),
    index("task_completions_member_idx").on(t.memberId),
  ],
);

/**
 * A section of a task's form, in order. After it, the form goes to
 * nextSectionId, or is submitted when that's null.
 */
export const taskFormSections = pgTable(
  "task_form_sections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
    title: text("title"),
    description: text("description"),
    nextSectionId: uuid("next_section_id").references(
      (): AnyPgColumn => taskFormSections.id,
      { onDelete: "set null" },
    ),
  },
  (t) => [index("task_form_sections_task_idx").on(t.taskId)],
);

/** A question on a task's form, in order within its section. */
export const taskQuestions = pgTable(
  "task_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    // Null on a form without sections.
    sectionId: uuid("section_id").references(() => taskFormSections.id, {
      onDelete: "cascade",
    }),
    position: smallint("position").notNull(),
    kind: text("kind").notNull(),
    label: text("label").notNull(),
    required: boolean("required").notNull().default(false),
    // The question's help text and its choices, and for each choice the
    // section it goes to, if any: { help?, choices?: [{ label }] }.
    options: jsonb("options"),
  },
  (t) => [
    check(
      "task_questions_kind",
      sql`${t.kind} in ('short', 'paragraph', 'choice', 'checkboxes', 'dropdown', 'date', 'file')`,
    ),
    index("task_questions_task_idx").on(t.taskId),
  ],
);

/**
 * A member's answers to a task's form, one per member, replaced when they
 * submit again. Approving it marks the task done.
 */
export const taskSubmissions = pgTable(
  "task_submissions",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    // By question id. A file answer keeps its stored file's id and name, so
    // the name stays after the file is deleted.
    answers: jsonb("answers").notNull(),
    state: text("state").notNull().default("submitted"),
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    decidedByMemberId: uuid("decided_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    // Why it was sent back, for the member.
    note: text("note"),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.memberId] }),
    check(
      "task_submissions_state",
      sql`${t.state} in ('submitted', 'approved', 'sent-back')`,
    ),
  ],
);

/**
 * A position's handover from one term's holders to the next, done through its
 * transition task. Once it's completed, the incoming holders' permissions
 * through the position start and the outgoing holders' stop.
 */
export const positionTransitions = pgTable(
  "position_transitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    positionId: uuid("position_id")
      .notNull()
      .references(() => positions.id),
    fromTermId: uuid("from_term_id")
      .notNull()
      .references(() => terms.id),
    toTermId: uuid("to_term_id")
      .notNull()
      .references(() => terms.id),
    taskId: uuid("task_id")
      .notNull()
      .unique()
      .references(() => tasks.id, { onDelete: "cascade" }),
    // Someone who held the position when it began was taken off it since.
    someoneLeft: boolean("someone_left").notNull().default(false),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    completedByMemberId: uuid("completed_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
  },
  (t) => [unique("position_transitions_once").on(t.positionId, t.toTermId)],
);

/**
 * A step of a hand-over someone has done, one row each: the four position
 * account steps the incoming holders do, and each side's tick-off. A row
 * keeps who did it and when, for the hand-over task's "Done by" lines.
 */
export const positionTransitionSteps = pgTable(
  "position_transition_steps",
  {
    transitionId: uuid("transition_id")
      .notNull()
      .references(() => positionTransitions.id, { onDelete: "cascade" }),
    step: text("step").notNull(),
    doneByMemberId: uuid("done_by_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    doneAt: timestamp("done_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.transitionId, t.step] }),
    check(
      "position_transition_steps_step",
      sql`${t.step} in ('backup-phone', 'backup-email', 'two-step', 'password', 'get-password', 'outgoing', 'incoming')`,
    ),
  ],
);

/**
 * What a group or a position may spend in a term. What it spent is the
 * ledger's "out" entries against it, added up when read.
 */
export const budgets = pgTable(
  "budgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id),
    groupId: uuid("group_id").references(() => groups.id),
    positionId: uuid("position_id").references(() => positions.id),
    name: text("name").notNull(),
    cents: integer("cents").notNull(),
    // Whether the group's chair, or the position's holders, can see it.
    holdersCanSee: boolean("holders_can_see").notNull().default(true),
    execBoardCanSee: boolean("exec_board_can_see").notNull().default(false),
    createdByMemberId: uuid("created_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check(
      "budgets_one_holder",
      sql`num_nonnulls(${t.groupId}, ${t.positionId}) = 1`,
    ),
    check("budgets_cents", sql`${t.cents} > 0`),
    // One budget per group, and per position, each term. Also serves reads
    // by term.
    unique("budgets_group_once").on(t.termId, t.groupId),
    unique("budgets_position_once").on(t.termId, t.positionId),
  ],
);

/** Other people and groups who can see a budget: one group or member per row. */
export const budgetAudiences = pgTable(
  "budget_audiences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    budgetId: uuid("budget_id")
      .notNull()
      .references(() => budgets.id, { onDelete: "cascade" }),
    groupId: uuid("group_id").references(() => groups.id),
    memberId: uuid("member_id").references(() => members.id, {
      onDelete: "cascade",
    }),
  },
  (t) => [
    check(
      "budget_audiences_one",
      sql`num_nonnulls(${t.groupId}, ${t.memberId}) = 1`,
    ),
    index("budget_audiences_budget_idx").on(t.budgetId),
  ],
);

/**
 * The ledger: money the chapter took in or paid out, recorded by hand by
 * whoever manages the ledger. Dues payments aren't added here by themselves.
 * The category is its name: HQ starts with a set of them, and one used here
 * that isn't among them is a category from then on.
 */
export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    direction: text("direction").notNull(),
    cents: integer("cents").notNull(),
    enteredOn: date("entered_on", { mode: "string" }).notNull(),
    category: text("category").notNull(),
    note: text("note").notNull(),
    // The budget an "out" entry was spent from. Deleting a budget clears this
    // first, so its entries stay.
    budgetId: uuid("budget_id").references(() => budgets.id, {
      onDelete: "restrict",
    }),
    recordedByMemberId: uuid("recorded_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    recordedAt: timestamp("recorded_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    index("ledger_entries_entered_on_idx").on(t.enteredOn),
    index("ledger_entries_budget_idx").on(t.budgetId),
    check("ledger_entries_cents", sql`${t.cents} > 0`),
    check("ledger_entries_direction", sql`${t.direction} in ('in', 'out')`),
  ],
);

/**
 * What a member with "Post announcements" posted, or scheduled to post. Who
 * may read it is worked out from its audience when it's read, so a member who
 * joins an account type later sees what was posted to it.
 */
export const announcements = pgTable(
  "announcements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    postedBy: uuid("posted_by")
      .notNull()
      .references(() => members.id),
    text: text("text").notNull(),
    // A confirmed upload of kind "announcement-image", and its alt text.
    imageFileId: uuid("image_file_id").references(() => storedFiles.id),
    imageDescription: text("image_description"),
    audience: jsonb("audience").$type<AnnouncementAudience>().notNull(),
    priority: text("priority").notNull().default("standard"),
    // The links shown as preview cards: lines of the text holding only a link.
    cardLinks: text("card_links")
      .array()
      .notNull()
      .default(sql`'{}'`),
    // When it's due to post, for a scheduled one; null when posted at once.
    postAt: timestamp("post_at", { withTimezone: true }),
    // Null while it waits for its time.
    postedAt: timestamp("posted_at", { withTimezone: true }),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    // When it was pinned, or null. Pinned ones are shown first, the most
    // recently pinned first, and no reader sees more than 3 of them.
    pinnedAt: timestamp("pinned_at", { withTimezone: true }),
    // A banner across the top of every page from bannerFrom until
    // bannerUntil: all four set, or none.
    bannerText: text("banner_text"),
    bannerTone: text("banner_tone"),
    bannerFrom: timestamp("banner_from", { withTimezone: true }),
    bannerUntil: timestamp("banner_until", { withTimezone: true }),
    // A pop-up shown once to each member in its window: all four set, or none.
    popupTitle: text("popup_title"),
    popupText: text("popup_text"),
    popupFrom: timestamp("popup_from", { withTimezone: true }),
    popupUntil: timestamp("popup_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check(
      "announcements_priority",
      sql`${t.priority} in ('standard', 'important')`,
    ),
    check(
      "announcements_banner_tone",
      sql`${t.bannerTone} in ('urgent', 'warning', 'notice')`,
    ),
    check(
      "announcements_banner_text_length",
      sql`char_length(${t.bannerText}) <= 120`,
    ),
    check(
      "announcements_banner_all_or_none",
      sql`num_nulls(${t.bannerText}, ${t.bannerTone}, ${t.bannerFrom}, ${t.bannerUntil}) in (0, 4)`,
    ),
    check(
      "announcements_popup_all_or_none",
      sql`num_nulls(${t.popupTitle}, ${t.popupText}, ${t.popupFrom}, ${t.popupUntil}) in (0, 4)`,
    ),
    check(
      "announcements_banner_window",
      sql`${t.bannerUntil} > ${t.bannerFrom}`,
    ),
    check("announcements_popup_window", sql`${t.popupUntil} > ${t.popupFrom}`),
    index("announcements_posted_idx").on(t.postedAt),
    // The shell reads live banners and pop-ups on every page.
    index("announcements_banner_until_idx")
      .on(t.bannerUntil)
      .where(sql`${t.bannerUntil} is not null`),
    index("announcements_popup_until_idx")
      .on(t.popupUntil)
      .where(sql`${t.popupUntil} is not null`),
  ],
);

/** A member closed an announcement's banner, or saw its pop-up. */
export const announcementDismissals = pgTable(
  "announcement_dismissals",
  {
    announcementId: uuid("announcement_id")
      .notNull()
      .references(() => announcements.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    bannerClosedAt: timestamp("banner_closed_at", { withTimezone: true }),
    popupSeenAt: timestamp("popup_seen_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.announcementId, t.memberId] })],
);

/**
 * Everyone a posted announcement has ever been for, so adding people to it
 * tells only the ones it hasn't reached. Someone taken off it stays here, and
 * so does someone whose notification is gone.
 */
export const announcementReached = pgTable(
  "announcement_reached",
  {
    announcementId: uuid("announcement_id")
      .notNull()
      .references(() => announcements.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.announcementId, t.memberId] })],
);

/**
 * An email an officer sent to a chosen group of members. Each copy's
 * sending is recorded in email_sends under the job "group-email:<id>".
 */
export const groupEmails = pgTable("group_emails", {
  // The form's idempotency key, so a double submit sends once.
  id: uuid("id").primaryKey(),
  sentByMemberId: uuid("sent_by_member_id").references(() => members.id, {
    onDelete: "set null",
  }),
  subject: text("subject").notNull(),
  // Sanitised HTML (lib/rich-text.ts).
  body: text("body").notNull(),
  // The saved filter it was sent to, read when it was sent.
  savedFilterId: uuid("saved_filter_id").references(() => savedFilters.id, {
    onDelete: "set null",
  }),
  sentAt: timestamp("sent_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
  recipientCount: integer("recipient_count").notNull(),
  // Members left out because email to them bounced, and because they had none.
  // Counts of their own, since who they were goes when an account is deleted.
  skippedBounced: integer("skipped_bounced").notNull(),
  skippedNoEmail: integer("skipped_no_email").notNull().default(0),
});

/**
 * A member a group email left out when it was sent, and why. Kept because
 * correcting their address takes them off any list worked out later, and the
 * officer still has to write to them. Deleting an account deletes its rows.
 * Emails sent before this table have none.
 */
export const groupEmailSkipped = pgTable(
  "group_email_skipped",
  {
    groupEmailId: uuid("group_email_id")
      .notNull()
      .references(() => groupEmails.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.groupEmailId, t.memberId] }),
    check(
      "group_email_skipped_reason",
      sql`${t.reason} in ('bounces', 'no-email')`,
    ),
  ],
);

/** Who a group email went to: one account type, group, position or member per row. */
export const groupEmailAudiences = pgTable(
  "group_email_audiences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    groupEmailId: uuid("group_email_id")
      .notNull()
      .references(() => groupEmails.id, { onDelete: "cascade" }),
    accountTypeId: uuid("account_type_id").references(() => accountTypes.id),
    groupId: uuid("group_id").references(() => groups.id),
    positionId: uuid("position_id").references(() => positions.id),
    memberId: uuid("member_id").references(() => members.id, {
      onDelete: "cascade",
    }),
  },
  (t) => [
    check(
      "group_email_audiences_one",
      sql`num_nonnulls(${t.accountTypeId}, ${t.groupId}, ${t.positionId}, ${t.memberId}) = 1`,
    ),
    index("group_email_audiences_email_idx").on(t.groupEmailId),
  ],
);

/**
 * A browser a member turned push notifications on in. Deleted when the push
 * service says it's gone.
 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    // The browser's keys for encrypting what's sent to it.
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    // The app's public key it subscribed with: it takes pushes signed with that
    // pair only. Null for one from before this was kept, until a push reaches
    // it; "not:" and a key when it's known only to be another one than that.
    publicKey: text("public_key"),
    // When its push service began to refuse it for a reason that lasts, and the
    // status it answered. Null once it takes a push.
    refusedAt: timestamp("refused_at", { withTimezone: true }),
    refusedStatus: smallint("refused_status"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [index("push_subscriptions_member_idx").on(t.memberId)],
);

/**
 * The chapter's late fee settings: one row, or none while late fees have
 * never been set (off). Turned off, the row stays with its last amount and
 * grace period, and the settings page starts afresh.
 */
export const lateFeeSettings = pgTable(
  "late_fee_settings",
  {
    // Always true: the table holds one row.
    id: boolean("id").primaryKey().default(true),
    enabled: boolean("enabled").notNull().default(false),
    cents: integer("cents").notNull(),
    // Days after dues are due before the fee is added.
    graceDays: integer("grace_days").notNull(),
    // Dues due on or after this day get late fees. Set when they're turned
    // on (that day less the grace period then), so dues whose grace period
    // had already ended get none, and changing the grace later never brings
    // them back: late fees never apply back in time.
    firstDueOn: date("first_due_on", { mode: "string" }),
  },
  (t) => [
    check("late_fee_settings_one_row", sql`${t.id}`),
    check("late_fee_settings_cents", sql`${t.cents} > 0`),
    check("late_fee_settings_grace", sql`${t.graceDays} between 0 and 365`),
  ],
);

/** A late fee added to a member for a term's dues: at most one each. */
export const lateFees = pgTable(
  "late_fees",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    termId: uuid("term_id")
      .notNull()
      .references(() => terms.id),
    cents: integer("cents").notNull(),
    // The day it was added, when it's due.
    dueOn: date("due_on", { mode: "string" }).notNull(),
    // The grace period's last day, which the member is told the dues
    // weren't paid by.
    unpaidBy: date("unpaid_by", { mode: "string" }).notNull(),
    addedAt: timestamp("added_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.memberId, t.termId] }),
    check("late_fees_cents", sql`${t.cents} > 0`),
  ],
);

/**
 * A chapter blog post, from its first draft on. `submitted` waits for a
 * publisher; `scheduled` is approved and publishes at `publishAt`. Edits to a
 * published or scheduled post wait in `pendingEdit`, so nothing unapproved
 * takes its place.
 */
export const blogPosts = pgTable(
  "blog_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authorMemberId: uuid("author_member_id")
      .notNull()
      .references(() => members.id),
    title: text("title").notNull().default(""),
    // Its address on the chapter website. Null follows the title until the
    // post is published; a draft may hold one another post has.
    slug: text("slug"),
    // A confirmed upload of kind "blog-image", and its alt text.
    coverFileId: uuid("cover_file_id").references(() => storedFiles.id),
    coverDescription: text("cover_description").notNull().default(""),
    // Empty uses the body's first words.
    excerpt: text("excerpt").notNull().default(""),
    body: text("body").notNull().default(""),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'`),
    readers: text("readers").$type<Readers>().notNull().default("members"),
    state: text("state").$type<PostState>().notNull().default("draft"),
    // Null follows the excerpt.
    metaDescription: text("meta_description"),
    // Null follows the cover.
    sharingImageFileId: uuid("sharing_image_file_id").references(
      () => storedFiles.id,
    ),
    // The time picked for it, kept while a submitted one waits.
    publishAt: timestamp("publish_at", { withTimezone: true }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    // When a published post last changed; null when it never has.
    editedAt: timestamp("edited_at", { withTimezone: true }),
    featuredAt: timestamp("featured_at", { withTimezone: true }),
    commentsOff: boolean("comments_off").notNull().default(false),
    // The publisher's note, until the post is submitted again.
    sentBackAt: timestamp("sent_back_at", { withTimezone: true }),
    sentBackByMemberId: uuid("sent_back_by_member_id").references(
      () => members.id,
    ),
    sentBackNote: text("sent_back_note"),
    // A published or scheduled post's changes that aren't live yet, and when
    // they were submitted for approval, if they were.
    pendingEdit: jsonb("pending_edit").$type<BlogFields>(),
    pendingSubmittedAt: timestamp("pending_submitted_at", {
      withTimezone: true,
    }),
    // A public post's images on the chapter website: each original's id and
    // the name of its copy under blog-public/media/.
    publicImages: jsonb("public_images")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    // The last save of a draft or of a pending edit.
    savedAt: timestamp("saved_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check("blog_posts_readers", sql`${t.readers} in ('members', 'public')`),
    check(
      "blog_posts_state",
      sql`${t.state} in ('draft', 'submitted', 'scheduled', 'published')`,
    ),
    check(
      "blog_posts_published_has_time",
      sql`(${t.state} = 'published') = (${t.publishedAt} is not null)`,
    ),
    check(
      "blog_posts_published_has_slug",
      sql`${t.state} <> 'published' or ${t.slug} is not null`,
    ),
    check(
      "blog_posts_scheduled_has_time",
      sql`${t.state} <> 'scheduled' or ${t.publishAt} is not null`,
    ),
    check(
      "blog_posts_featured_published",
      sql`${t.featuredAt} is null or ${t.state} = 'published'`,
    ),
    check(
      "blog_posts_pending_published",
      sql`${t.pendingEdit} is null or ${t.state} in ('scheduled', 'published')`,
    ),
    check(
      "blog_posts_pending_submitted",
      sql`${t.pendingSubmittedAt} is null or ${t.pendingEdit} is not null`,
    ),
    check(
      "blog_posts_sent_back_all_or_none",
      sql`num_nulls(${t.sentBackAt}, ${t.sentBackByMemberId}, ${t.sentBackNote}) in (0, 3)`,
    ),
    check("blog_posts_tags_count", sql`cardinality(${t.tags}) <= 8`),
    check(
      "blog_posts_meta_description_length",
      sql`char_length(${t.metaDescription}) <= 160`,
    ),
    uniqueIndex("blog_posts_slug_unique")
      .on(t.slug)
      .where(sql`${t.state} = 'published'`),
    // One featured post at a time.
    uniqueIndex("blog_posts_one_featured")
      .on(sql`(true)`)
      .where(sql`${t.featuredAt} is not null`),
    index("blog_posts_published_idx").on(t.publishedAt, t.id),
    index("blog_posts_author_idx").on(t.authorMemberId),
    index("blog_posts_tags_idx").using("gin", t.tags),
    index("blog_posts_cover_idx").on(t.coverFileId),
    index("blog_posts_sharing_image_idx").on(t.sharingImageFileId),
    index("blog_posts_sent_back_by_idx").on(t.sentBackByMemberId),
  ],
);

/** What a post's fields were at each save, kept until 90 days after it's published. */
export const blogPostVersions = pgTable(
  "blog_post_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    postId: uuid("post_id")
      .notNull()
      .references(() => blogPosts.id, { onDelete: "cascade" }),
    savedByMemberId: uuid("saved_by_member_id")
      .notNull()
      .references(() => members.id),
    fields: jsonb("fields").$type<BlogFields>().notNull(),
    savedAt: timestamp("saved_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    index("blog_post_versions_post_idx").on(t.postId, t.savedAt),
    index("blog_post_versions_saved_by_idx").on(t.savedByMemberId),
    index("blog_post_versions_saved_at_idx").on(t.savedAt),
  ],
);

export const blogCategories = pgTable(
  "blog_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull(),
  },
  (t) => [
    check(
      "blog_categories_name_length",
      sql`char_length(${t.name}) between 1 and 24`,
    ),
    // No two alike, whatever their letter case.
    uniqueIndex("blog_categories_name_unique").on(sql`lower(${t.name})`),
  ],
);

export const blogPostCategories = pgTable(
  "blog_post_categories",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => blogPosts.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => blogCategories.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.postId, t.categoryId] }),
    index("blog_post_categories_category_idx").on(t.categoryId),
  ],
);

export const blogLikes = pgTable(
  "blog_likes",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => blogPosts.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.postId, t.memberId] }),
    index("blog_likes_member_idx").on(t.memberId),
  ],
);

/** A comment on a post, or a reply to one. A reply never has replies. */
export const blogComments = pgTable(
  "blog_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    postId: uuid("post_id")
      .notNull()
      .references(() => blogPosts.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => blogComments.id, {
      onDelete: "cascade",
    }),
    authorMemberId: uuid("author_member_id")
      .notNull()
      .references(() => members.id),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    check(
      "blog_comments_text_length",
      sql`char_length(${t.text}) between 1 and 2000`,
    ),
    index("blog_comments_post_idx").on(t.postId, t.createdAt),
    index("blog_comments_parent_idx").on(t.parentId),
    index("blog_comments_author_idx").on(t.authorMemberId),
  ],
);

export const blogCommentLikes = pgTable(
  "blog_comment_likes",
  {
    commentId: uuid("comment_id")
      .notNull()
      .references(() => blogComments.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.commentId, t.memberId] }),
    index("blog_comment_likes_member_idx").on(t.memberId),
  ],
);

/** Who opened a post, each member once. */
export const blogPostViews = pgTable(
  "blog_post_views",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => blogPosts.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    viewedAt: timestamp("viewed_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.postId, t.memberId] }),
    index("blog_post_views_member_idx").on(t.memberId),
  ],
);

/**
 * What HQ does about a term by itself: it carries over what the term before it
 * had, or it leaves the term alone. That's settled once, when the term is
 * created while the switch is on for everyone, or for the terms there already,
 * when the switch goes on. HQ never copies anything into a term that isn't
 * settled, or that has no row.
 */
export const termStarts = pgTable("term_starts", {
  termId: uuid("term_id")
    .primaryKey()
    .references(() => terms.id, { onDelete: "cascade" }),
  // Null while it has only been reviewed by someone testing the feature.
  settledAt: timestamp("settled_at", { withTimezone: true }),
  // Null for one HQ carries over. Otherwise it never does, whatever changes.
  leftAloneBecause: text("left_alone_because", {
    enum: [
      "under-way",
      "chosen",
      "began-while-off",
      "first",
      // The term it was to carry over was deleted first.
      "source-deleted",
    ],
  }),
  // The term it was carried over from, once anything has been.
  fromTermId: uuid("from_term_id").references(() => terms.id, {
    onDelete: "set null",
  }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewedByMemberId: uuid("reviewed_by_member_id").references(
    () => members.id,
    { onDelete: "set null" },
  ),
  // The term it would have been carried over from then.
  reviewedFromTermId: uuid("reviewed_from_term_id").references(() => terms.id, {
    onDelete: "set null",
  }),
  // Requirements follow the current mark, so making the term current early
  // carries them before the rest.
  requirementsCarriedAt: timestamp("requirements_carried_at", {
    withTimezone: true,
  }),
  requirementsCarriedByMemberId: uuid(
    "requirements_carried_by_member_id",
  ).references(() => members.id, { onDelete: "set null" }),
  // Set once, when the term starts. Nothing is carried again after that.
  carriedAt: timestamp("carried_at", { withTimezone: true }),
  // Whose change started it, or null when HQ did the night before.
  carriedByMemberId: uuid("carried_by_member_id").references(() => members.id, {
    onDelete: "set null",
  }),
  carriedBecause: text("carried_because", {
    enum: ["night-before", "made-current", "created", "dates-changed"],
  }),
  // How many had each status as it started, since they change afterwards.
  statusesAtStart:
    jsonb("statuses_at_start").$type<
      { id: string; name: string; count: number }[]
    >(),
});

/**
 * What an officer chose to carry into a term or leave out: every checkbox they
 * could change, as it stood when they saved. Starting the term replaces them
 * with what was decided then, so afterwards they're the record of it.
 */
export const termStartChoices = pgTable(
  "term_start_choices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    termId: uuid("term_id")
      .notNull()
      .references(() => termStarts.termId, { onDelete: "cascade" }),
    // Someone who held a position last term.
    positionId: uuid("position_id").references(() => positions.id, {
      onDelete: "cascade",
    }),
    memberId: uuid("member_id").references(() => members.id, {
      onDelete: "cascade",
    }),
    // Last term's grant.
    grantId: uuid("grant_id").references(() => grants.id, {
      onDelete: "cascade",
    }),
    requirementId: uuid("requirement_id").references(() => requirements.id, {
      onDelete: "cascade",
    }),
    carry: boolean("carry").notNull(),
    // How its checkbox started out. Someone who started ticked and has
    // graduated since isn't carried over; one ticked on purpose is.
    startedTicked: boolean("started_ticked"),
  },
  (t) => [
    check(
      "term_start_choices_one_target",
      sql`num_nonnulls(${t.positionId}, ${t.grantId}, ${t.requirementId}) = 1 and (${t.positionId} is null) = (${t.memberId} is null)`,
    ),
    unique("term_start_choices_once")
      .on(t.termId, t.positionId, t.memberId, t.grantId, t.requirementId)
      .nullsNotDistinct(),
  ],
);

/** Who one of a chapter chat's settings lets do something. */
type ChatAllows = "everyone" | "admins" | "some";
type ChatThing = "write" | "react" | "add" | "pin" | "remove" | "edit";
type SetBy = { memberId: string; at: string };

/**
 * A private chat between members. The messages themselves are never here:
 * they're with the messages service, and this is who's in the chat and what
 * they may do there. `version` goes up with every change to anything the
 * service is told about a chat, its people included.
 */
export const chats = pgTable(
  "chats",
  {
    // The id the browser made, so starting one twice makes one.
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", {
      enum: ["direct", "group", "event", "chapter"],
    }).notNull(),
    // Null for a one-to-one, or a group nobody named.
    name: text("name"),
    description: text("description"),
    // The file's id in the messages service, which holds it.
    photoFileId: uuid("photo_file_id"),
    // A hash of the ids of the people in a one-to-one or a group, sorted.
    peopleKey: text("people_key"),
    // A group that ended up with the same people as another one because
    // someone left. Starting that chat again opens the other one.
    twin: boolean("twin").notNull().default(false),
    eventId: uuid("event_id")
      .unique()
      .references(() => events.id, { onDelete: "set null" }),
    // One chat for all of a repeating event's dates.
    seriesId: uuid("series_id")
      .unique()
      .references(() => eventSeries.id, { onDelete: "set null" }),
    // A chapter chat for every current member of the chapter.
    everyone: boolean("everyone").notNull().default(false),
    // How many people a chapter chat is for who don't fit in it.
    waiting: integer("waiting").notNull().default(0),
    // Chapter chats only.
    permissions: jsonb("permissions").$type<Record<ChatThing, ChatAllows>>(),
    // Null: someone new sees nothing from before they joined. Otherwise when
    // that was turned on, and someone new sees messages from then on.
    earlierVisibleSince: timestamp("earlier_visible_since", {
      withTimezone: true,
    }),
    // Who set each and when, for a report about one of them.
    detailsSet: jsonb("details_set")
      .$type<Partial<Record<"name" | "description" | "photo", SetBy>>>()
      .notNull()
      .default({}),
    version: integer("version").notNull().default(1),
    startedByMemberId: uuid("started_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    // When an event's chat moved to Archived for everyone.
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    // When the last person left.
    emptiedAt: timestamp("emptied_at", { withTimezone: true }),
    // A chapter chat nobody can write in any more, until it's deleted.
    readOnlyUntil: timestamp("read_only_until", { withTimezone: true }),
    readOnlyWhy: text("read_only_why", { enum: ["group-deleted", "deleted"] }),
    deletedByMemberId: uuid("deleted_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
  },
  (t) => [
    check(
      "chats_kind",
      sql`${t.kind} in ('direct', 'group', 'event', 'chapter')`,
    ),
    check("chats_name_length", sql`char_length(${t.name}) between 1 and 60`),
    check(
      "chats_description_length",
      sql`char_length(${t.description}) between 1 and 140`,
    ),
    check(
      "chats_people_key",
      sql`(${t.kind} in ('direct', 'group')) = (${t.peopleKey} is not null)`,
    ),
    check("chats_twin", sql`not ${t.twin} or ${t.kind} = 'group'`),
    check(
      "chats_event",
      sql`num_nonnulls(${t.eventId}, ${t.seriesId}) <= (${t.kind} = 'event')::int`,
    ),
    check(
      "chats_chapter",
      sql`(${t.kind} = 'chapter') = (${t.permissions} is not null) and (${t.kind} = 'chapter' or (not ${t.everyone} and ${t.earlierVisibleSince} is null and ${t.readOnlyUntil} is null))`,
    ),
    check(
      "chats_read_only",
      sql`(${t.readOnlyUntil} is null) = (${t.readOnlyWhy} is null) and (${t.readOnlyWhy} is null or ${t.readOnlyWhy} in ('group-deleted', 'deleted'))`,
    ),
    // The same people have one one-to-one and one group.
    uniqueIndex("chats_same_people_once")
      .on(t.kind, t.peopleKey)
      .where(sql`not ${t.twin}`),
    uniqueIndex("chats_one_for_everyone")
      .on(t.everyone)
      .where(sql`${t.everyone} and ${t.readOnlyUntil} is null`),
  ],
);

/**
 * Who is or was in a chat: a row for each time they were, since what they can
 * read is what was said between `sees_from` and `left_at`.
 */
export const chatMembers = pgTable(
  "chat_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    // Set once, as the row is made.
    seesFrom: timestamp("sees_from", { withTimezone: true }).notNull(),
    addedByMemberId: uuid("added_by_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    isAdmin: boolean("is_admin").notNull().default(false),
    // The settings of a chapter chat that are "some" and reach them, kept so a
    // change to their groups, positions or account type can be told from none.
    reachedBy: jsonb("reached_by").$type<ChatThing[]>().notNull().default([]),
    leftAt: timestamp("left_at", { withTimezone: true }),
    // "followed": HQ took them out of a chapter chat that stopped reaching them.
    leftHow: text("left_how", {
      enum: ["left", "removed", "cancelled", "followed"],
    }),
  },
  (t) => [
    check(
      "chat_members_left",
      sql`(${t.leftAt} is null) = (${t.leftHow} is null) and (${t.leftHow} is null or ${t.leftHow} in ('left', 'removed', 'cancelled', 'followed'))`,
    ),
    uniqueIndex("chat_members_in_once")
      .on(t.chatId, t.memberId)
      .where(sql`${t.leftAt} is null`),
    index("chat_members_chat_idx").on(t.chatId),
    index("chat_members_member_idx").on(t.memberId),
  ],
);

/** Who a chapter chat is for: one account type, group or position per row. */
export const chatAudiences = pgTable(
  "chat_audiences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    accountTypeId: uuid("account_type_id").references(() => accountTypes.id),
    groupId: uuid("group_id").references(() => groups.id),
    positionId: uuid("position_id").references(() => positions.id),
  },
  (t) => [
    check(
      "chat_audiences_one",
      sql`num_nonnulls(${t.accountTypeId}, ${t.groupId}, ${t.positionId}) = 1`,
    ),
    index("chat_audiences_chat_idx").on(t.chatId),
  ],
);

/**
 * Whom a chapter chat's setting lets besides its group admins, while it's
 * "some": one account type, group or position per row. It counts only people
 * in the chat.
 */
export const chatPermissionAudiences = pgTable(
  "chat_permission_audiences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    permission: text("permission", {
      enum: ["write", "react", "add", "pin", "remove", "edit"],
    }).notNull(),
    accountTypeId: uuid("account_type_id").references(() => accountTypes.id),
    groupId: uuid("group_id").references(() => groups.id),
    positionId: uuid("position_id").references(() => positions.id),
  },
  (t) => [
    check(
      "chat_permission_audiences_permission",
      sql`${t.permission} in ('write', 'react', 'add', 'pin', 'remove', 'edit')`,
    ),
    check(
      "chat_permission_audiences_one",
      sql`num_nonnulls(${t.accountTypeId}, ${t.groupId}, ${t.positionId}) = 1`,
    ),
    index("chat_permission_audiences_chat_idx").on(t.chatId),
  ],
);

/** Who blocked whom in Messages. Only the one who did ever sees it. */
export const messageBlocks = pgTable(
  "message_blocks",
  {
    blockerMemberId: uuid("blocker_member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    blockedMemberId: uuid("blocked_member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.blockerMemberId, t.blockedMemberId] }),
    index("message_blocks_blocked_idx").on(t.blockedMemberId),
    check(
      "message_blocks_someone_else",
      sql`${t.blockerMemberId} <> ${t.blockedMemberId}`,
    ),
  ],
);

/**
 * Numbers what the messages service is told about members. Taken before
 * reading the member, so the service can tell an older state from a newer one
 * whatever order they arrive in.
 */
export const messagesMemberVersion = pgSequence("messages_member_version");

/** One of a group's details as it was when the group was reported. */
export type ReportedDetail = {
  value: string;
  /** Who set it and when; null when HQ doesn't know. */
  memberId: string | null;
  at: string | null;
};

/**
 * A message someone reported, with a copy of it and up to 10 before it, or a
 * group's name, photo and description. The one place HQ holds what members
 * wrote to each other. Deleted 12 months after it was made.
 */
export const messageReports = pgTable(
  "message_reports",
  {
    // The id the browser made, so sending one twice makes one.
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: ["message", "group"] }).notNull(),
    chatId: uuid("chat_id").references(() => chats.id, {
      onDelete: "set null",
    }),
    // Oldest first: the reported one is the last.
    messages: jsonb("messages")
      .$type<ReportedMessage[]>()
      .notNull()
      .default([]),
    groupDetails:
      jsonb("group_details").$type<
        Partial<Record<"name" | "description" | "photo", ReportedDetail>>
      >(),
    reporterMemberId: uuid("reporter_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    // Null for a group: whoever set its details is who that report is about.
    reportedMemberId: uuid("reported_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    reason: text("reason", {
      enum: ["harassment", "unsafe", "spam", "other"],
    }).notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    messageRemovedAt: timestamp("message_removed_at", { withTimezone: true }),
    messageRemovedByMemberId: uuid("message_removed_by_member_id").references(
      () => members.id,
      { onDelete: "set null" },
    ),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedByMemberId: uuid("closed_by_member_id").references(() => members.id, {
      onDelete: "set null",
    }),
    closingNote: text("closing_note"),
  },
  (t) => [
    check(
      "message_reports_kind",
      sql`${t.kind} in ('message', 'group') and (${t.kind} = 'group') = (${t.groupDetails} is not null) and (${t.kind} = 'message') = (jsonb_array_length(${t.messages}) > 0)`,
    ),
    check(
      "message_reports_reason",
      sql`${t.reason} in ('harassment', 'unsafe', 'spam', 'other')`,
    ),
    check(
      "message_reports_closed",
      sql`${t.closedAt} is not null or (${t.closedByMemberId} is null and ${t.closingNote} is null)`,
    ),
  ],
);

/** Members who can't write messages, react or start chats until someone turns it back on. */
export const messageSendingOff = pgTable("message_sending_off", {
  memberId: uuid("member_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  turnedOffAt: timestamp("turned_off_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$defaultFn(now),
  turnedOffByMemberId: uuid("turned_off_by_member_id").references(
    () => members.id,
    { onDelete: "set null" },
  ),
  reportId: uuid("report_id").references(() => messageReports.id, {
    onDelete: "set null",
  }),
});

// What the system admin's Logs page shows besides the audit log. None of
// these hold a password, code, key, link, message text, address or anyone's
// contact details.

/**
 * What went wrong, the same error as one row with a count. A copy of what
 * PostHog gets, so Logs works when PostHog can't be reached.
 */
export const errorLog = pgTable(
  "error_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Already cleaned of any value a failed query was given.
    message: text("message").notNull(),
    // The route or file it happened in.
    location: text("location").notNull(),
    status: text("status", { enum: ["open", "fixed"] })
      .notNull()
      .default("open"),
    times: integer("times").notNull().default(1),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    appVersion: text("app_version"),
    // The page's pattern, never its address.
    page: text("page"),
  },
  (t) => [
    unique("error_log_same_error").on(t.message, t.location),
    index("error_log_last_seen_idx").on(t.lastSeenAt),
  ],
);

/** A system admin's sign-in, a wrong password or code, or a lockout. */
export const systemSignInLog = pgTable(
  "system_sign_in_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    status: text("status", {
      enum: ["signed-in", "wrong-password", "wrong-code", "locked-out"],
    }).notNull(),
    // Null when nobody has the address that was typed; never what was typed.
    systemAdminId: text("system_admin_id").references(() => systemAdmins.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull(),
    // "Chrome on Windows", from the browser's own name for itself.
    device: text("device").notNull(),
  },
  (t) => [index("system_sign_in_log_at_idx").on(t.at)],
);

/** One email job: how many it went to, never to whom. */
export const emailLog = pgTable(
  "email_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // The job it records, so a retry updates the same entry.
    outboxId: uuid("outbox_id").unique(),
    at: timestamp("at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    status: text("status", { enum: ["sent", "failed", "waiting"] }).notNull(),
    kind: text("kind").notNull(),
    recipients: integer("recipients").notNull().default(0),
    detail: text("detail").notNull().default(""),
    willRetry: boolean("will_retry").notNull().default(false),
  },
  (t) => [index("email_log_at_idx").on(t.at)],
);

/** One background job, such as a reminder or a calendar update. */
export const jobLog = pgTable(
  "job_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    outboxId: uuid("outbox_id").unique(),
    at: timestamp("at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
    status: text("status", { enum: ["done", "failed", "waiting"] }).notNull(),
    job: text("job").notNull(),
    tries: integer("tries").notNull().default(1),
    detail: text("detail").notNull().default(""),
    willRetry: boolean("will_retry").notNull().default(false),
  },
  (t) => [index("job_log_at_idx").on(t.at)],
);
