import { asc, gte, or, eq } from "drizzle-orm";
import type { PickableMember } from "@/components/member-picker";
import { listAccountTypes } from "@/server/account-types";
import type { Database } from "@/server/db";
import { terms } from "@/server/db/schema";
import { listGroups, pickerMembers } from "@/server/groups";
import { holdersOf } from "@/server/permissions/last-admin";
import type { ProfileViewer } from "@/server/profile-fields";
import type { TaskAudience } from "@/server/tasks";
import type { FormTerm } from "./task-form";

// What the task form offers: the terms a task can be set in and everyone it
// can be for.

/** Terms that haven't ended, soonest first, and the task's own term when editing. */
export async function formTerms(
  db: Database,
  today: string,
  keep?: string,
): Promise<FormTerm[]> {
  return db
    .select({ id: terms.id, name: terms.name, endsOn: terms.endsOn })
    .from(terms)
    .where(
      keep
        ? or(gte(terms.endsOn, today), eq(terms.id, keep))
        : gte(terms.endsOn, today),
    )
    .orderBy(asc(terms.startsOn));
}

/** The audience picker's choices, each id "kind:id". */
export async function formChoices(
  db: Database,
  viewer: ProfileViewer,
): Promise<PickableMember[]> {
  const [types, groups, people] = await Promise.all([
    listAccountTypes(db),
    listGroups(db, null),
    pickerMembers(db, viewer),
  ]);
  return [
    ...types.map((t) => ({
      kind: "account-type" as const,
      id: `account-type:${t.id}`,
      name: t.name,
      initials: "",
      detail: "Account type",
    })),
    ...groups.map((g) => ({
      kind: "group" as const,
      id: `group:${g.id}`,
      name: g.name,
      initials: "",
      detail: "Group",
    })),
    ...groups.flatMap((g) =>
      g.positions.map((p) => ({
        kind: "position" as const,
        id: `position:${p.id}`,
        name: p.name,
        initials: "",
        detail: g.name,
      })),
    ),
    ...people.map((m) => ({
      kind: "member" as const,
      id: `member:${m.id}`,
      name: m.name,
      initials: m.initials,
      detail: m.detail,
    })),
  ];
}

/** The people who can be named to approve a form's answers: those who hold "Approve form answers". */
export async function formApprovers(
  db: Database,
  viewer: ProfileViewer,
): Promise<PickableMember[]> {
  const [people, holders] = await Promise.all([
    pickerMembers(db, viewer),
    holdersOf(db, "approve-form-answers"),
  ]);
  return people
    .filter((m) => holders.has(m.id))
    .map((m) => ({
      kind: "member" as const,
      id: m.id,
      name: m.name,
      initials: m.initials,
      detail: m.detail,
    }));
}

/** A saved audience as the picker's ids. */
export function chosenIds(a: TaskAudience): string[] {
  return [
    ...a.accountTypeIds.map((id) => `account-type:${id}`),
    ...a.groupIds.map((id) => `group:${id}`),
    ...a.positionIds.map((id) => `position:${id}`),
    ...a.memberIds.map((id) => `member:${id}`),
  ];
}
