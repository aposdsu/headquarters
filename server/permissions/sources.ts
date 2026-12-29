import { eq, inArray } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  groups,
  positionOverrides,
  positions,
} from "../db/schema.ts";
import { loadMemberNames } from "../members/name.ts";
import type { Holder } from "../roles.ts";
import { loadPositionNames } from "../position-names.ts";
import { listTerms, termForToday } from "../terms.ts";
import { loadAccess, type Source } from "./check.ts";
import { PERMISSIONS, type Permission } from "./list.ts";
import { hiddenPermissions } from "./offered.ts";
import { allIn } from "../in-turn.ts";

/** A source with everything its line names. */
export type NamedSource =
  | { kind: "admin" }
  | {
      kind: "role";
      roleName: string;
      termName: string;
      holder: Holder;
      /** A group's role, reaching them as whoever leads the group. */
      leads?: true;
    }
  | {
      kind: "override";
      positionName: string;
      /** Null once whoever set it is gone. */
      setBy: string | null;
      setAt: Date;
    };

export type SourcedPermission = {
  permission: Permission;
  label: string;
  heading: string;
  sources: NamedSource[];
};

/**
 * What a member can do today and why, for showing on screen. Which
 * permissions they have, and what an override takes away, come from the
 * permission check itself, so this only adds the names.
 */
export async function loadPermissionSources(db: Database, memberId: string) {
  const access = await loadAccess(db, memberId);
  const all = [...access.permissions, ...access.takenAway].flatMap(
    ([, sources]) => sources,
  );
  const ids = (pick: (s: Source) => string | undefined) => [
    ...new Set(all.flatMap((s) => pick(s) ?? [])),
  ];
  const positionIds = [
    ...new Set([
      ...access.positionIds,
      ...ids((s) => ("positionId" in s ? s.positionId : undefined)),
    ]),
  ];
  const groupIds = ids((s) => ("groupId" in s ? s.groupId : undefined));
  const typeIds = [
    ...new Set([
      ...(access.accountTypeId ? [access.accountTypeId] : []),
      ...ids((s) => ("accountTypeId" in s ? s.accountTypeId : undefined)),
    ]),
  ];
  const overrideIds = ids((s) =>
    s.kind === "override" ? s.overrideId : undefined,
  );

  const [held, inGroups, types, overrides, terms, today] = await allIn(db, [
    async () =>
      positionIds.length
        ? db
            .select({
              id: positions.id,
              name: positions.name,
              groupName: groups.name,
              isExecutiveBoard: groups.isExecutiveBoard,
            })
            .from(positions)
            .innerJoin(groups, eq(groups.id, positions.groupId))
            .where(inArray(positions.id, positionIds))
        : [],
    async () =>
      groupIds.length
        ? db
            .select({ id: groups.id, name: groups.name })
            .from(groups)
            .where(inArray(groups.id, groupIds))
        : [],
    async () =>
      typeIds.length
        ? db
            .select({ id: accountTypes.id, name: accountTypes.name })
            .from(accountTypes)
            .where(inArray(accountTypes.id, typeIds))
        : [],
    async () =>
      overrideIds.length
        ? db
            .select()
            .from(positionOverrides)
            .where(inArray(positionOverrides.id, overrideIds))
        : [],
    async () => listTerms(db),
    async () => termForToday(db),
  ]);
  const names = await loadMemberNames(db, [
    memberId,
    ...overrides.flatMap((o) => o.setByMemberId ?? []),
  ]);
  const called = await loadPositionNames(db);
  const byId = <T extends { id: string }>(rows: T[]) =>
    new Map(rows.map((r) => [r.id, r]));
  const positionOf = byId(held);
  const groupOf = byId(inGroups);
  const typeOf = byId(types);
  const overrideOf = byId(overrides);
  const termOf = byId(terms);
  const self = names.get(memberId);

  function named(s: Source): NamedSource[] {
    if (s.kind === "admin") return [s];
    if (s.kind === "override") {
      const o = overrideOf.get(s.overrideId);
      // Removed since the check read it: it no longer says anything.
      if (!o) return [];
      return [
        {
          kind: "override",
          positionName: called.get(s.positionId)!,
          setBy: (o.setByMemberId && names.get(o.setByMemberId)?.name) || null,
          setAt: o.setAt,
        },
      ];
    }
    const holder: Holder =
      s.kind === "group"
        ? { kind: s.kind, id: s.groupId!, name: groupOf.get(s.groupId!)!.name }
        : s.kind === "position"
          ? {
              kind: s.kind,
              id: s.positionId!,
              name: called.get(s.positionId!)!,
            }
          : s.kind === "account-type"
            ? {
                kind: s.kind,
                id: s.accountTypeId!,
                name: typeOf.get(s.accountTypeId!)!.name,
              }
            : { kind: s.kind, id: memberId, name: self!.name };
    return [
      {
        kind: "role",
        roleName: s.roleName,
        termName: termOf.get(s.termId)!.name,
        holder,
        ...(s.leads && { leads: true }),
      },
    ];
  }

  const hidden = await hiddenPermissions(db);
  /** In HQ's list order, without the ones whose feature is off for everyone. */
  const list = (from: Map<Permission, Source[]>): SourcedPermission[] =>
    PERMISSIONS.flatMap((p) => {
      if (hidden.has(p.name)) return [];
      const sources = from.get(p.name)?.flatMap(named);
      return sources?.length
        ? [{ permission: p.name, label: p.label, heading: p.heading, sources }]
        : [];
    });

  return {
    isAdmin: access.isAdmin,
    /** The executive board positions they hold today. */
    officerPositions: access.positionIds.flatMap((id) => {
      const p = positionOf.get(id);
      return p?.isExecutiveBoard ? [p] : [];
    }),
    accountType: access.accountTypeId
      ? (typeOf.get(access.accountTypeId)?.name ?? null)
      : null,
    termName: today?.name ?? null,
    permissions: list(access.permissions),
    takenAway: list(access.takenAway),
  };
}
