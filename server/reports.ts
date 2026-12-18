import { eq, inArray } from "drizzle-orm";
import {
  filterOwes,
  filterProgress,
  type OwesFilters,
  type ProgressFilters,
} from "../lib/report-filters.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { members, profileAnswers } from "./db/schema.ts";
import { loadOwesTable, storeOrdersOwed, withStoreOrders } from "./dues.ts";
import type { Access } from "./permissions/check.ts";
import {
  canSee,
  listProfileFields,
  profileViewer,
  type Visibility,
} from "./profile-fields.ts";
import { progressReport } from "./progress.ts";

// Copy emails and Copy phones on the report lists: the contact details of
// every member a list shows, not a page of it.

export type ContactField = "email" | "phone";

export type ContactRequest = { termId: string; field: ContactField } & (
  | { list: "member-progress" | "whos-behind"; filters?: ProgressFilters }
  | { list: "who-owes"; filters?: OwesFilters }
);

/** The members a list shows for the term, in its order, with the filters applied. */
async function listedMembers(
  db: Database,
  access: Access,
  request: ContactRequest,
): Promise<string[]> {
  if (request.list === "who-owes") {
    const { timeZone } = await getChapterSettings(db);
    return filterOwes(
      withStoreOrders(
        await loadOwesTable(db, request.termId),
        await storeOrdersOwed(db, access),
      ),
      request.filters ?? {},
      chapterToday(timeZone),
    ).map((r) => r.memberId);
  }
  const { members: rows } = await progressReport(db, access, request.termId);
  return filterProgress(rows, {
    ...request.filters,
    // Who's behind is the members behind on something, whatever "Show" says.
    ...(request.list === "whos-behind" && { show: "behind" as const }),
  }).map((r) => r.memberId);
}

/**
 * Who of these members the viewer may see a contact field for (the profile
 * field's own visibility, a member's choice where the chapter lets them
 * choose, and Manage the roster seeing every one); null when it is nobody but
 * themself. Like the Member details report: the viewer's own answer alone
 * doesn't make a private field something they can copy.
 */
async function contactVisibility(
  db: Database,
  access: Access,
  key: ContactField,
  ids: readonly string[],
): Promise<((memberId: string) => boolean) | null> {
  const [fields, viewer] = await Promise.all([
    listProfileFields(db),
    profileViewer(db, access),
  ]);
  const field = fields.find((f) => f.key === key);
  if (!field) return null;
  const answers = await db
    .select({
      memberId: profileAnswers.memberId,
      visibility: profileAnswers.visibility,
    })
    .from(profileAnswers)
    .where(eq(profileAnswers.fieldId, field.id));
  const choice = new Map(answers.map((a) => [a.memberId, a.visibility]));
  const mayCopy = (memberId: string) =>
    canSee(
      field,
      (choice.get(memberId) ?? null) as Visibility | null,
      memberId,
      viewer,
    );
  const offered =
    canSee(field, null, "", viewer) ||
    ids.some((id) => id !== viewer.memberId && mayCopy(id));
  return offered ? mayCopy : null;
}

/** The contact fields the viewer may copy for these members: one button each. */
export async function copyableFields(
  db: Database,
  access: Access,
  ids: readonly string[],
  fields: readonly ContactField[],
): Promise<ContactField[]> {
  const offered = await Promise.all(
    fields.map((f) => contactVisibility(db, access, f, ids)),
  );
  return fields.filter((_, i) => offered[i]);
}

/**
 * The emails or phone numbers of every member a list shows that the viewer
 * may see. A member with no value is left out, and a field the viewer may see
 * for no one but themself gives nothing. Checks no permission and no feature
 * switch.
 */
export async function copyContacts(
  db: Database,
  access: Access,
  request: ContactRequest,
): Promise<string[]> {
  const ids = await listedMembers(db, access, request);
  if (ids.length === 0) return [];
  const [mayCopy, people] = await Promise.all([
    contactVisibility(db, access, request.field, ids),
    db
      .select({ id: members.id, email: members.email, phone: members.phone })
      .from(members)
      .where(inArray(members.id, ids)),
  ]);
  if (!mayCopy) return [];
  const valueOf = new Map(people.map((p) => [p.id, p[request.field]]));
  return ids.flatMap((id) => {
    const value = valueOf.get(id)?.trim();
    return value && mayCopy(id) ? [value] : [];
  });
}
