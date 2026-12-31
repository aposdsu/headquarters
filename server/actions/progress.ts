import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { attendedWords } from "../../lib/attended-words.ts";
import { formatDuration } from "../../lib/duration.ts";
import { toCsv } from "../csv.ts";
import { members, terms } from "../db/schema.ts";
import { termSlug } from "../dues.ts";
import { can, loadAccess } from "../permissions/check.ts";
import {
  memberProgress,
  ownProgressSort,
  PROGRESS_SORTS,
  requirementProgress,
  sortProgress,
} from "../progress.ts";
import { filterProgressMembers, loadProgressTable } from "../progress-table.ts";
import { currentTerm, getRequirement } from "../requirements.ts";
import { defineAction, defineRead, Forbidden, NotFound } from "./define.ts";

/**
 * A member's progress (see memberProgress), for the current term when no
 * term is given. Members read their own, in the order they chose; someone
 * else's is for the officers who already open a requirement's pages: those
 * who set requirements or add credit by hand.
 */
export const viewMemberProgress = defineRead({
  input: z.object({ memberId: z.uuid(), termId: z.uuid().optional() }),
  permission: "any-member",
  feature: "requirements",
  run: async ({ db, actor, input }) => {
    const own = input.memberId === actor.memberId;
    if (!own) await officer(db, actor.memberId);
    // With no current term nobody owes anything yet.
    const termId = input.termId ?? (await currentTerm(db))?.id;
    if (!termId) return [];
    const rows = await memberProgress(db, {
      memberId: input.memberId,
      termId,
    });
    return own
      ? sortProgress(rows, await ownProgressSort(db, actor.memberId))
      : rows;
  },
});

/** The order of the member's own progress rows, kept on their account for Home and Requirements. */
export const sortOwnProgress = defineAction({
  name: "progress.sort",
  input: z.object({ sort: z.enum(PROGRESS_SORTS) }),
  permission: "any-member",
  feature: "requirements",
  run: async ({ tx, actor, input }) => {
    const [me] = await tx
      .update(members)
      .set({ progressSort: input.sort })
      .where(eq(members.id, actor.memberId))
      .returning({ id: members.id });
    return { id: me!.id };
  },
  // Only how their own page is sorted changed: nothing for the audit log.
  audit: () => null,
});

/**
 * Everyone's progress on one requirement (see requirementProgress), for the
 * current term when no term is given, for the same officers.
 */
export const viewRequirementProgress = defineRead({
  input: z.object({ requirementId: z.uuid(), termId: z.uuid().optional() }),
  permission: "any-member",
  feature: "requirements",
  run: async ({ db, actor, input }) => {
    await officer(db, actor.memberId);
    const termId = input.termId ?? (await currentTerm(db))?.id;
    return termId
      ? requirementProgress(db, { requirementId: input.requirementId, termId })
      : [];
  },
});

/** Refuses anyone who can't set requirements or add credit by hand. */
async function officer(db: Database, memberId: string) {
  const access = await loadAccess(db, memberId);
  if (!can(access, "set-requirements") && !can(access, "add-credit-by-hand")) {
    throw new Forbidden();
  }
}

const PACE_WORDS = {
  behind: "Behind",
  "cant-meet": "Can't meet",
  "on-pace": "On pace",
  met: "Met",
  "not-started": "Not started",
  counter: "",
} as const;

/**
 * One requirement's progress table as a CSV file: the members its search and
 * filters leave. Downloading is its own permission on top of opening the
 * requirement, and the audit log keeps that it happened, never who was in it.
 */
export const downloadRequirementProgress = defineAction({
  name: "progress.download-requirement",
  input: z.object({
    requirementId: z.uuid(),
    termId: z.uuid().optional(),
    search: z.string().max(200).optional(),
    pace: z
      .enum(["", "behind", "on-pace", "met", "cant-meet", "not-started"])
      .optional(),
    accountTypeId: z.uuid().optional(),
  }),
  permission: "download-csvs",
  feature: "requirements",
  run: async ({ tx, actor, input }) => {
    await officer(tx, actor.memberId);
    const termId = input.termId ?? (await currentTerm(tx))?.id;
    const r = termId
      ? await getRequirement(tx, input.requirementId, termId)
      : null;
    if (!termId || !r) throw new NotFound("That requirement");
    const [term] = await tx
      .select({ name: terms.name })
      .from(terms)
      .where(eq(terms.id, termId));
    const table = await loadProgressTable(tx, r);
    const figure = (n: number) =>
      r.kind === "hours" ? formatDuration(n) : String(n);
    return {
      fileName: `${termSlug(r.name)}-${termSlug(term!.name)}.csv`,
      csv: toCsv([
        [
          "Member",
          "Account type",
          "Progress",
          "Required",
          "Needed by now",
          "Pace",
        ],
        ...filterProgressMembers(table.members, input).map((m) => [
          m.name,
          m.accountType,
          m.attendance ? attendedWords(m) : figure(m.term),
          m.attendance
            ? `${m.attendance.percent}%`
            : m.target === null
              ? "–"
              : figure(m.target),
          m.attendance || m.neededByNow === null || m.status === "met"
            ? "–"
            : figure(m.neededByNow),
          PACE_WORDS[m.status],
        ]),
      ]),
    };
  },
  audit: (input) => ({
    summary: "Downloaded a requirement's progress",
    recordType: "requirement",
    recordId: input.requirementId,
    recordName: "Requirement progress",
  }),
});
