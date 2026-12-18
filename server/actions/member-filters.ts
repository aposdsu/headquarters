import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { savedFilters } from "../db/schema.ts";
import { filterSchema } from "../members/saved-filters.ts";
import { can, loadAccess } from "../permissions/check.ts";
import {
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";

// An officer's saved filters on the officer table. Saving and deleting are the
// officer's own filters only, and need "Manage the roster" like the table's
// other changes.

const FEATURE = "member-filters";

/** One officer's saves one at a time, so two at once can't both add a name. */
async function ownFilters(tx: Database, actor: Actor) {
  if (!can(await loadAccess(tx, actor.memberId), "manage-the-roster")) {
    throw new Forbidden();
  }
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`saved-filters:${actor.memberId}`}))`,
  );
  return eq(savedFilters.memberId, actor.memberId);
}

const named = (name: string) =>
  sql`lower(${savedFilters.name}) = lower(${name})`;

const auditEntry =
  (summary: string) =>
  (_input: unknown, filter: { id: string; name: string }) => ({
    summary,
    recordType: "saved-filter",
    recordId: filter.id,
    recordName: filter.name,
  });

/**
 * Saves a filter under a name. With an id it changes that filter; without
 * one it adds a filter, or replaces the officer's filter of the same name
 * (ignoring case), which keeps its id so anything pointing at it still does.
 */
export const saveMemberFilter = defineAction({
  name: "members.save-filter",
  input: z.object({
    id: z.uuid().optional(),
    name: z.string().trim().min(1).max(80),
    filter: filterSchema,
  }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const own = await ownFilters(tx, actor);
    const { name, filter } = input;
    const [sameName] = await tx
      .select({ id: savedFilters.id })
      .from(savedFilters)
      .where(
        and(
          own,
          named(name),
          input.id ? ne(savedFilters.id, input.id) : undefined,
        ),
      );
    if (input.id) {
      if (sameName) {
        throw new InvalidInput(
          "name",
          "You already have a filter with that name.",
        );
      }
      const [row] = await tx
        .update(savedFilters)
        .set({ name, filter })
        .where(and(own, eq(savedFilters.id, input.id)))
        .returning({ id: savedFilters.id, name: savedFilters.name });
      if (!row) throw new NotFound("That filter");
      return row;
    }
    const [row] = sameName
      ? await tx
          .update(savedFilters)
          .set({ name, filter })
          .where(eq(savedFilters.id, sameName.id))
          .returning({ id: savedFilters.id, name: savedFilters.name })
      : await tx
          .insert(savedFilters)
          .values({ memberId: actor.memberId, name, filter })
          .returning({ id: savedFilters.id, name: savedFilters.name });
    return row!;
  },
  audit: auditEntry("Saved a member filter"),
});

/** Deletes one of the officer's own filters. */
export const deleteMemberFilter = defineAction({
  name: "members.delete-filter",
  input: z.object({ filterId: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const own = await ownFilters(tx, actor);
    const [row] = await tx
      .delete(savedFilters)
      .where(and(own, eq(savedFilters.id, input.filterId)))
      .returning({ id: savedFilters.id, name: savedFilters.name });
    if (!row) throw new NotFound("That filter");
    return row;
  },
  audit: auditEntry("Deleted a member filter"),
});
