import { and, asc, eq, isNull } from "drizzle-orm";
import type { PickableMember } from "@/components/member-picker";
import type { AnnouncementAudience } from "@/lib/announcements";
import { typeChain } from "@/lib/audience";
import {
  nextRequirementColor,
  type RequirementColor,
} from "@/lib/requirement-colors";
import {
  loadReach,
  reachedMembers,
  stillInHq,
  type AudienceRow,
} from "@/server/audience";
import {
  googleCalendarsOn,
  otherCalendarColors,
  type CalendarAudience,
} from "@/server/calendars";
import type { Database } from "@/server/db";
import { accountTypes, groups, roles } from "@/server/db/schema";
import { loadChoices } from "@/server/free-time";
import { pickerMembers } from "@/server/groups";
import type { Access } from "@/server/permissions/check";
import { profileViewer } from "@/server/profile-fields";
import { listRequirements } from "@/server/requirements";
import { termIncludingToday } from "@/server/terms";
import { plural } from "../../../groups/parts";

// What the calendar form offers for "Who can see it": each choice with how
// many members it reaches this term, the types each account type includes,
// and the color a new calendar starts on.

export async function loadCalendarFormData(db: Database, access: Access) {
  const term = await termIncludingToday(db);
  // One after another: inside a transaction they share one connection.
  const types = await db
    .select({
      id: accountTypes.id,
      name: accountTypes.name,
      pluralName: accountTypes.pluralName,
    })
    .from(accountTypes)
    .where(isNull(accountTypes.deletedAt))
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name));
  const choices = await loadChoices(db);
  const people = await pickerMembers(db, await profileViewer(db, access));
  const reach = await loadReach(db, term?.id ?? null);
  const everyone = await reachedMembers(db, "everyone", term?.id ?? null);
  const [board] = await db
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.isExecutiveBoard, true), isNull(groups.deletedAt)));
  const colors = [
    ...(await listRequirements(db)).map((r) => r.color),
    ...(await otherCalendarColors(db)),
  ];
  // Keyed by plain id for the browser: the ids are unique across kinds.
  const reached: Record<string, string[]> = {};
  for (const [key, ids] of reach.members)
    reached[key.slice(key.indexOf(":") + 1)] = [...ids];
  const count = (id: string) => reached[id]?.length ?? 0;
  const pickable: PickableMember[] = [
    ...types.map((t) => ({
      id: t.id,
      name: t.name,
      initials: "",
      detail: plural(count(t.id), "member"),
      kind: "account-type" as const,
    })),
    ...choices.groups.map((g) => ({
      id: g.id,
      name: g.name,
      initials: "",
      detail: plural(count(g.id), "member"),
      kind: "group" as const,
    })),
    ...choices.positions.map((p) => ({
      id: p.id,
      name: p.name,
      initials: "",
      detail: p.groupName,
      kind: "position" as const,
    })),
    ...people,
  ];
  return {
    /** Whether HQ keeps the chapter's calendars in Google. */
    inGoogle: await googleCalendarsOn(db),
    everyoneCount: everyone.length,
    boardId: board?.id ?? null,
    boardCount: board ? count(board.id) : 0,
    accountTypes: types.map((t) => ({
      id: t.id,
      plural: t.pluralName || t.name,
      count: count(t.id),
      // The types it builds on, nearest first, so ticking one includes it.
      chain: typeChain(reach.buildsOn, t.id).slice(1),
    })),
    // Some account types starts with Actives ticked.
    activesId: types.find((t) => t.name === "Active")?.id ?? null,
    pickable,
    reach: reached,
    nextColor: nextRequirementColor(colors) as RequirementColor,
  };
}

export type CalendarFormData = Awaited<ReturnType<typeof loadCalendarFormData>>;

/**
 * A calendar's saved rows as the form's four choices, without anything
 * deleted since. With nothing left it's still for some people, with nobody
 * chosen, so the form asks for a new choice.
 */
export async function choiceOf(
  db: Database,
  saved: CalendarAudience,
  boardId: string | null,
): Promise<AnnouncementAudience> {
  if (saved === "everyone") return { kind: "everyone" };
  const live = await stillInHq(db, saved);
  const audience = saved.filter((r) =>
    live.has((r.accountTypeId ?? r.groupId ?? r.positionId ?? r.memberId)!),
  );
  const ids = (k: keyof AudienceRow) => audience.flatMap((r) => r[k] ?? []);
  if (audience.length === 1 && boardId && audience[0]!.groupId === boardId) {
    return { kind: "executive-board" };
  }
  if (audience.length && audience.every((r) => r.accountTypeId)) {
    return { kind: "account-types", accountTypeIds: ids("accountTypeId") };
  }
  return {
    kind: "custom",
    accountTypeIds: ids("accountTypeId"),
    groupIds: ids("groupId"),
    positionIds: ids("positionId"),
    memberIds: ids("memberId"),
  };
}

/**
 * What Add editors offers: positions, groups, roles and members. Account
 * types aren't: a calendar is edited by people with a job, never by a whole
 * kind of member.
 */
export async function loadEditorChoices(
  db: Database,
  access: Access,
): Promise<PickableMember[]> {
  const term = await termIncludingToday(db);
  // One after another: inside a transaction they share one connection.
  const choices = await loadChoices(db);
  const people = await pickerMembers(db, await profileViewer(db, access));
  const reach = await loadReach(db, term?.id ?? null);
  const roleRows = await db
    .select({ id: roles.id, name: roles.name })
    .from(roles)
    .orderBy(asc(roles.name));
  return [
    ...choices.positions.map((p) => ({
      id: p.id,
      name: p.name,
      initials: "",
      detail: p.groupName,
      kind: "position" as const,
    })),
    ...choices.groups.map((g) => ({
      id: g.id,
      name: g.name,
      initials: "",
      detail: plural(reach.members.get(`group:${g.id}`)?.size ?? 0, "member"),
      kind: "group" as const,
    })),
    ...roleRows.map((r) => ({
      id: r.id,
      name: r.name,
      initials: "",
      // Placeholder copy, not yet worded by the designer.
      detail: "Role",
      kind: "role" as const,
    })),
    ...people,
  ];
}
