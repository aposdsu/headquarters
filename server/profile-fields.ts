import { formatPhone } from "../lib/phone.ts";
import { and, asc, count, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { reachesMember, type Reacher } from "./audience.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  groups,
  members,
  profileAnswers,
  profileFields,
  terms,
} from "./db/schema.ts";
import { memberName } from "./members/name.ts";
import { can, type Access } from "./permissions/check.ts";
import { loadAccessForRender } from "./permissions/render-access.ts";
import { loadPositionNames } from "./position-names.ts";
import { allIn } from "./in-turn.ts";

// The fields a profile shows and who may see each answer. Every check here
// runs on the server: an answer the viewer may not see is left out of what's
// sent, never hidden in the browser.

export type Visibility = "everyone" | "some" | "officers" | "private";
export type WhoDecides = "chapter" | "member";
export type WhoEdits = "member-and-officers" | "only-officers" | "nobody";
export type Kind = "short-text" | "paragraph" | "date" | "choice";
export type Audience = {
  accountTypeIds: string[];
  groupIds: string[];
  positionIds: string[];
};

export type ProfileField = {
  id: string;
  /** Which built-in field this is ("phone"), or null for the chapter's own. */
  key: string | null;
  name: string;
  kind: Kind;
  options: string[];
  builtIn: boolean;
  visibility: Visibility;
  audience: Audience;
  whoDecides: WhoDecides;
  whoEdits: WhoEdits;
  askDuringOnboarding: boolean;
};

/** Built-in fields whose values live on the member's record, not as answers. */
export const ON_MEMBER = ["name", "pronouns", "phone", "email", "birthday"];

/** HQ always asks for these during onboarding, so it can't be turned off. */
export const ALWAYS_ASKED = ["name", "phone", "email"];

/** Kept by an import and shown nowhere: the app has its own last sign-in. */
const IMPORT_ONLY = "last-signed-in-apoonline";

/**
 * Every profile field, in the order profiles show them. Only an import asks
 * for the ones it keeps without showing.
 */
export async function listProfileFields(
  db: Database,
  { imported = false } = {},
): Promise<ProfileField[]> {
  const [rows, termNames] = await allIn(db, [
    async () =>
      db
        .select()
        .from(profileFields)
        .orderBy(asc(profileFields.sortOrder), asc(profileFields.name)),
    async () =>
      db.select({ name: terms.name }).from(terms).orderBy(asc(terms.startsOn)),
  ]);
  const shown = rows.filter((f) => imported || f.key !== IMPORT_ONLY);
  return shown.map((f) => ({
    id: f.id,
    key: f.key,
    name: f.name,
    audience: f.audience,
    askDuringOnboarding: f.askDuringOnboarding,
    kind: f.kind as Kind,
    // Graduation class is a choice of the chapter's terms.
    options:
      f.key === "graduation-class" ? termNames.map((t) => t.name) : f.options,
    builtIn: f.key !== null,
    visibility: f.visibility as Visibility,
    whoDecides: f.whoDecides as WhoDecides,
    whoEdits: f.whoEdits as WhoEdits,
  }));
}

/** The fields onboarding asks every new member for, in profile order. */
export async function listOnboardingFields(
  db: Database,
): Promise<ProfileField[]> {
  return (await listProfileFields(db)).filter((f) => f.askDuringOnboarding);
}

/**
 * Who is looking at a profile, as far as who-can-see is concerned: their
 * access as audiences read it (their account type with every type it builds
 * on, their groups and positions), and what the other choices need.
 */
export type ProfileViewer = Reacher & {
  /** Officers who manage the roster see every field and edit any profile. */
  managesRoster: boolean;
  /** Holds a position in the executive board today. */
  isOfficer: boolean;
};

export async function profileViewer(
  db: Database,
  access: Access,
): Promise<ProfileViewer> {
  const board = access.groupIds.length
    ? await db
        .select({ id: groups.id })
        .from(groups)
        .where(
          and(
            eq(groups.isExecutiveBoard, true),
            inArray(groups.id, access.groupIds),
          ),
        )
    : [];
  return {
    memberId: access.memberId,
    isAdmin: access.isAdmin,
    onExecutiveBoard: access.onExecutiveBoard,
    managesRoster: can(access, "manage-the-roster"),
    isOfficer: board.length > 0,
    accountTypeIds: access.accountTypeIds,
    groupIds: access.groupIds,
    positionIds: access.positionIds,
  };
}

/**
 * Who an answer shows to: the member's own choice when the field lets them
 * choose. "Some people" means the field's audience, so once the chapter stops
 * choosing some people, that choice falls back to the chapter's.
 */
export function shownTo(
  field: Pick<ProfileField, "visibility" | "whoDecides">,
  choice: Visibility | null,
): Visibility {
  if (field.whoDecides !== "member" || !choice) return field.visibility;
  if (choice === "some" && field.visibility !== "some") return field.visibility;
  return choice;
}

/** Whether the viewer may see this member's answer to the field. */
export function canSee(
  field: Pick<ProfileField, "visibility" | "whoDecides" | "audience">,
  choice: Visibility | null,
  memberId: string,
  viewer: ProfileViewer,
): boolean {
  if (viewer.memberId === memberId || viewer.managesRoster) return true;
  switch (shownTo(field, choice)) {
    case "everyone":
      return true;
    case "officers":
      return viewer.isOfficer;
    case "private":
      return false;
    case "some":
      return reachesMember(viewer, field.audience);
  }
}

/** Whether the viewer may change this member's answer to the field. */
export function canEdit(
  field: Pick<ProfileField, "whoEdits">,
  memberId: string,
  viewer: Pick<ProfileViewer, "memberId" | "managesRoster">,
): boolean {
  if (field.whoEdits === "nobody") return false;
  if (viewer.managesRoster) return true;
  return (
    field.whoEdits === "member-and-officers" && viewer.memberId === memberId
  );
}

/** "03-18": how the birthday is written as an answer. */
export const birthdayValue = (month: number, day: number) =>
  `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** A field as the viewer sees it on one member's profile. */
export type ShownField = ProfileField & {
  value: string | null;
  /** The member's own choice of who sees it, for a field they decide. */
  choice: Visibility | null;
  /** Who sees the answer, after the member's choice. */
  shownTo: Visibility;
};

/**
 * The member's fields the viewer may see, in profile order, with their
 * answers (null when there's none). Null when there's no such member.
 */
export async function loadShownFields(
  db: Database,
  viewer: ProfileViewer,
  memberId: string,
): Promise<ShownField[] | null> {
  const [[member], fields, answers] = await allIn(db, [
    async () =>
      db
        .select({
          firstName: members.firstName,
          preferredFirstName: members.preferredFirstName,
          lastName: members.lastName,
          pronouns: members.pronouns,
          phone: members.phone,
          email: members.email,
          birthdayMonth: members.birthdayMonth,
          birthdayDay: members.birthdayDay,
        })
        .from(members)
        .where(eq(members.id, memberId)),
    async () => listProfileFields(db),
    async () =>
      db
        .select({
          fieldId: profileAnswers.fieldId,
          value: profileAnswers.value,
          visibility: profileAnswers.visibility,
        })
        .from(profileAnswers)
        .where(eq(profileAnswers.memberId, memberId)),
  ]);
  if (!member) return null;
  const byField = new Map(answers.map((a) => [a.fieldId, a]));
  const onMember: Record<string, string | null> = {
    name: memberName(member),
    pronouns: member.pronouns,
    phone: formatPhone(member.phone),
    email: member.email,
    birthday:
      member.birthdayMonth && member.birthdayDay
        ? birthdayValue(member.birthdayMonth, member.birthdayDay)
        : null,
  };
  return fields.flatMap((f) => {
    const answer = byField.get(f.id);
    const choice = (answer?.visibility ?? null) as Visibility | null;
    if (!canSee(f, choice, memberId, viewer)) return [];
    const value =
      f.key && ON_MEMBER.includes(f.key)
        ? onMember[f.key]!
        : (answer?.value ?? null);
    return [{ ...f, value, choice, shownTo: shownTo(f, choice) }];
  });
}

/**
 * The fields a profile page shows: a field with no answer is left out,
 * except on the member's own profile when onboarding asks for it, so they
 * see it's missing.
 */
export function onProfile<
  F extends { value: string | null; askDuringOnboarding: boolean },
>(fields: F[], isSelf: boolean): F[] {
  return fields.filter(
    (f) => f.value !== null || (isSelf && f.askDuringOnboarding),
  );
}

/** What `viewerId` sees of `memberId`'s profile fields, in profile order. */
export async function readProfileFields(
  db: Database,
  viewerId: string,
  memberId: string,
): Promise<
  {
    id: string;
    key: string | null;
    name: string;
    kind: Kind;
    value: string | null;
  }[]
> {
  const viewer = await profileViewer(
    db,
    await loadAccessForRender(db, viewerId),
  );
  const shown = onProfile(
    (await loadShownFields(db, viewer, memberId)) ?? [],
    viewerId === memberId,
  );
  return shown.map(({ id, key, name, kind, value }) => ({
    id,
    key,
    name,
    kind,
    value,
  }));
}

/** "Actives, Service Committee and VP Service" */
const joinNames = (names: string[]) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/**
 * The names of who sees each field shown to "some" people ("Actives and
 * PNMs"), by field id, for the eye's words. Deleted account types, groups and positions are left out.
 */
export async function audienceNames(
  db: Database,
  fields: Pick<ShownField, "id" | "shownTo" | "audience">[],
): Promise<Record<string, string>> {
  const some = fields.filter((f) => f.shownTo === "some");
  if (!some.length) return {};
  const [types, groupRows, positionNames] = await allIn(db, [
    async () =>
      db
        .select({
          id: accountTypes.id,
          name: accountTypes.pluralName,
          single: accountTypes.name,
        })
        .from(accountTypes)
        .where(isNull(accountTypes.deletedAt)),
    async () =>
      db
        .select({ id: groups.id, name: groups.name })
        .from(groups)
        .where(isNull(groups.deletedAt)),
    async () => loadPositionNames(db, { deleted: false }),
  ]);
  const name = new Map([
    ...types.map((t) => [t.id, t.name || t.single] as const),
    ...groupRows.map((g) => [g.id, g.name] as const),
    ...positionNames,
  ]);
  return Object.fromEntries(
    some.map((f) => {
      const a = f.audience;
      const ids = [...a.accountTypeIds, ...a.groupIds, ...a.positionIds];
      return [f.id, joinNames(ids.flatMap((id) => name.get(id) ?? []))];
    }),
  );
}

/**
 * The eye's words on the member's own profile, or null for a field every
 * member sees. `some` is the audience's names.
 */
export function whoCanSee(shown: Visibility, some = ""): string | null {
  switch (shown) {
    case "everyone":
      return null;
    case "officers":
      return "Only officers can see this";
    case "private":
      return "Only you and roster officers can see this";
    case "some":
      return `Only ${some} can see this`;
  }
}

/** How many members answered each field, by field id: for "Delete field?". */
export async function answerCounts(
  db: Database,
): Promise<Record<string, number>> {
  const rows = await db
    .select({ fieldId: profileAnswers.fieldId, n: count() })
    .from(profileAnswers)
    .where(isNotNull(profileAnswers.value))
    .groupBy(profileAnswers.fieldId);
  return Object.fromEntries(rows.map((r) => [r.fieldId, r.n]));
}
