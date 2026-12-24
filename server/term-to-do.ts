import { and, eq, isNull } from "drizzle-orm";
import { startDayHref } from "../lib/requirements-start.ts";
import { listAccountTypes } from "./account-types.ts";
import type { Database } from "./db/index.ts";
import {
  budgets,
  duesTerms,
  grants,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  requirementTerms,
  terms,
} from "./db/schema.ts";
import { termSlug } from "./dues.ts";
import { isOn } from "./features/check.ts";
import type { Feature } from "./features/list.ts";
import { getGraduationOrder } from "./graduation.ts";
import { can, type Access } from "./permissions/check.ts";
import type { Permission } from "./permissions/list.ts";

import { inChapter, type Named } from "./term-start.ts";

// What a term still needs from officers: after HQ has started it, what it
// can't choose for them, and for one it leaves alone, everything.

export type ToDo = {
  title: string;
  href: string;
  /** Where it stands, or null when it's done. */
  left: string | null;
};

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** Each thing's row, only for someone who can do it. */
export async function loadToDo(
  db: Database,
  access: Access,
  term: Named,
  which: "started" | "left-alone",
): Promise<ToDo[]> {
  const may = async (feature: Feature, permission: Permission) =>
    can(access, permission) && (await isOn(db, feature, access));
  const none = (n: number) => (n ? null : `None for ${term.name}`);
  const rows: (ToDo | null)[] = [];

  if (
    which === "started" &&
    (await may("graduation-order", "change-a-members-status"))
  ) {
    rows.push(await toGraduate(db, term));
  }
  if (await may("groups-and-positions", "manage-groups-and-positions")) {
    const { all, filled } = await positionsFilled(db, term);
    const href = `/groups/assign?term=${term.id}`;
    const left =
      which === "started"
        ? `${all - filled} ${all - filled === 1 ? "has" : "have"} nobody`
        : `${filled} of ${all} filled`;
    rows.push({
      title: "Assign positions",
      href,
      left: filled < all ? left : null,
    });
  }
  if (which === "left-alone") {
    if (await may("roles-and-grants", "change-permissions")) {
      rows.push({
        title: "Give roles",
        href: `/permissions?tab=grants&term=${term.id}`,
        left: none(await db.$count(grants, eq(grants.termId, term.id))),
      });
    }
    if (await may("requirements", "set-requirements")) {
      rows.push({
        title: "Set requirements",
        href: `/requirements?term=${term.id}`,
        left: none(
          await db.$count(
            requirementTerms,
            eq(requirementTerms.termId, term.id),
          ),
        ),
      });
    }
    if (await may("roster", "change-a-members-status")) {
      const n = await withoutStatus(db, term);
      rows.push({
        title: "Set statuses",
        href: "/members/manage",
        left: n ? plural(n, "member has none", "members have none") : null,
      });
    }
  }
  if (await may("chapter-setup", "change-term-dates")) {
    const [chosen] = await db
      .select({ on: terms.requirementsStartOn })
      .from(terms)
      .where(eq(terms.id, term.id));
    // Placeholder copy, not yet worded by the designer.
    rows.push({
      title: "Choose when requirements start",
      href: startDayHref(term.id),
      left: chosen?.on ? null : `Not chosen for ${term.name}`,
    });
  }
  if (await may("dues", "manage-dues-and-fees")) {
    const [set] = await db
      .select({ termId: duesTerms.termId })
      .from(duesTerms)
      .where(eq(duesTerms.termId, term.id));
    rows.push({
      title: "Set dues",
      href: `/money/dues/${termSlug(term.name)}`,
      left: set ? null : `Not set for ${term.name}`,
    });
  }
  if (await may("ledger", "manage-the-ledger")) {
    rows.push({
      title: "Set budgets",
      href: `/money?term=${termSlug(term.name)}&tab=budgets`,
      left: none(await db.$count(budgets, eq(budgets.termId, term.id))),
    });
  }
  return rows.flatMap((row) => row ?? []);
}

/** Members still at the first step of the graduation order. */
async function toGraduate(db: Database, term: Named): Promise<ToDo | null> {
  const { accountTypeIds } = await getGraduationOrder(db);
  if (accountTypeIds.length < 2) return null;
  const first = (await listAccountTypes(db)).find(
    (t) => t.id === accountTypeIds[0],
  );
  if (!first) return null;
  const waiting = await db
    .select({ id: members.id })
    .from(memberAccountTypes)
    .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
    .where(
      and(
        eq(memberAccountTypes.termId, term.id),
        eq(memberAccountTypes.accountTypeId, first.id),
        inChapter,
      ),
    );
  return {
    title: "Graduate members",
    href: "/members/manage",
    left: waiting.length
      ? plural(waiting.length, first.name, first.pluralName)
      : null,
  };
}

async function positionsFilled(db: Database, term: Named) {
  const live = await db
    .select({ id: positions.id })
    .from(positions)
    .where(isNull(positions.deletedAt));
  const held = await db
    .selectDistinct({ id: positionHolders.positionId })
    .from(positionHolders)
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .where(
      and(eq(positionHolders.termId, term.id), isNull(positions.deletedAt)),
    );
  return { all: live.length, filled: held.length };
}

async function withoutStatus(db: Database, term: Named) {
  const rows = await db
    .select({ id: members.id })
    .from(members)
    .leftJoin(
      memberAccountTypes,
      and(
        eq(memberAccountTypes.memberId, members.id),
        eq(memberAccountTypes.termId, term.id),
      ),
    )
    .where(and(inChapter, isNull(memberAccountTypes.memberId)));
  return rows.length;
}
