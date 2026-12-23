import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { savedFilters } from "../db/schema.ts";
import { can, type Access } from "../permissions/check.ts";
import { CONDITIONS, type Filter } from "./table-view.ts";

// The filters an officer saved on the officer table. Each is a row of its own
// so a group email can point at one; they are always read and written for the
// signed-in officer only.

const choices = z.array(z.string().max(100)).max(100);
const CONDITION_KEYS = Object.keys(CONDITIONS) as [
  keyof typeof CONDITIONS,
  ...(keyof typeof CONDITIONS)[],
];

/**
 * A filter as the officer table builds it. A key left out takes the "no
 * filter" value, so a partial filter is fine and what's stored is always whole.
 */
export const filterSchema = z.object({
  status: choices.default([]),
  position: choices.default([]),
  pnmClass: choices.default([]),
  signedIn: z.enum(["", "7", "30", "not-30", "never"]).default(""),
  bounces: z.boolean().default(false),
  twoStepOff: z.boolean().default(false),
  missing: z.string().max(36).optional(),
  rows: z
    .array(
      z.object({
        column: z.string().max(100),
        condition: z.enum(CONDITION_KEYS),
        value: z.string().max(200),
      }),
    )
    .max(20)
    .default([]),
}) satisfies z.ZodType<Filter, unknown>;

export type SavedFilter = { id: string; name: string; filter: Filter };

/** The officer's own saved filters by name; none for someone who can't save them. */
export async function listSavedFilters(
  db: Database,
  access: Access,
): Promise<SavedFilter[]> {
  if (!can(access, "manage-the-roster")) return [];
  const rows = await db
    .select({
      id: savedFilters.id,
      name: savedFilters.name,
      filter: savedFilters.filter,
    })
    .from(savedFilters)
    .where(eq(savedFilters.memberId, access.memberId))
    .orderBy(sql`lower(${savedFilters.name})`, savedFilters.id);
  // A filter that no longer fits is left out rather than read as "everyone".
  return rows.flatMap((r) => {
    const parsed = filterSchema.safeParse(r.filter);
    return parsed.success
      ? [{ id: r.id, name: r.name, filter: parsed.data }]
      : [];
  });
}
