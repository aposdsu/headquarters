import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import { deleteRefusal, memberCounts } from "../account-types.ts";
import { buildsOnChange } from "../builds-on-change.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { accountTypes, featureSwitchAudience, grants } from "../db/schema.ts";
import { followBuildsOn } from "../dues-tasks.ts";
import { loadAccess } from "../permissions/check.ts";
import { listTerms } from "../terms.ts";
import { defineAction, defineRead, InvalidInput, NotFound } from "./define.ts";

// Chapter settings › Account types: the kinds of member the chapter has,
// in the order the roster's tabs use, and which type builds on which (a
// member of a type also gets every role given to the types it builds on; the
// permission check reads that). Each change saves on its own, under "Change
// chapter settings".

const PERMISSION = "change-chapter-settings";
const FEATURE = "chapter-setup";

const direction = z.enum(["up", "down"]);

const fields = {
  name: z
    .string()
    .trim()
    .min(1, "Enter the account type's name.")
    .max(40, "Keep the name to 40 characters or fewer."),
  pluralName: z
    .string()
    .trim()
    .min(1, "Enter the name for more than one.")
    .max(40, "Keep the name to 40 characters or fewer."),
  buildsOnId: z.uuid().nullish(),
};

type Row = typeof accountTypes.$inferSelect;

/** Every account type that isn't deleted, in order. */
const liveTypes = (db: Database) =>
  db
    .select()
    .from(accountTypes)
    .where(isNull(accountTypes.deletedAt))
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name));

/**
 * The same, locked until the transaction ends. "no key", so work that holds
 * members' rows can still add rows that point at a type instead of
 * deadlocking with this. Deleting one asks for "update", which waits for
 * those rows, so a type can't go while someone is being given it.
 */
const lockTypes = (
  tx: Database,
  strength: "update" | "no key update" = "no key update",
): Promise<Row[]> => liveTypes(tx).for(strength);

/** Refuses a name another account type has, or a "builds on" that makes a loop. */
function checkFields(
  types: Row[],
  input: { name: string; buildsOnId?: string | null },
  self?: Row,
) {
  const existing = types.find(
    (t) =>
      t.id !== self?.id && t.name.toLowerCase() === input.name.toLowerCase(),
  );
  if (existing) {
    throw new InvalidInput(
      "name",
      `There's already an account type called ${existing.name}.`,
    );
  }
  if (!input.buildsOnId) return;
  const base = types.find((t) => t.id === input.buildsOnId);
  if (!base) throw new NotFound("That account type");
  if (!self) return;
  if (base.id === self.id) {
    throw new InvalidInput(
      "buildsOnId",
      `${self.name} can't build on itself. Choose another type.`,
    );
  }
  // Follow what the chosen type builds on; reaching this one is a loop.
  const byId = new Map(types.map((t) => [t.id, t]));
  const seen = new Set<string>();
  for (let at: Row | undefined = base; at && !seen.has(at.id);) {
    seen.add(at.id);
    if (at.buildsOnId === self.id) {
      throw new InvalidInput(
        "buildsOnId",
        `${at.name} builds on ${self.name} already, so ${self.name} can't build on ${base.name}. Choose another type.`,
      );
    }
    at = at.buildsOnId ? byId.get(at.buildsOnId) : undefined;
  }
}

const audit = (
  summary: string,
  type: { id: string; name: string },
): {
  summary: string;
  recordType: string;
  recordId: string;
  recordName: string;
} => ({
  summary,
  recordType: "account-type",
  recordId: type.id,
  recordName: type.name,
});

const shown = (t: Row) => ({
  id: t.id,
  name: t.name,
  pluralName: t.pluralName,
  buildsOnId: t.buildsOnId,
});

/**
 * Adds an account type last in the order. The form sends a new id each time
 * it opens, so sending it twice adds one type.
 */
export const createAccountType = defineAction({
  name: "account-types.create",
  input: z.object({ id: z.uuid().optional(), ...fields }),
  permission: PERMISSION,
  feature: FEATURE,
  permissionGiversCheck: true,
  once: (input) => input,
  run: async ({ tx, input }) => {
    const types = await lockTypes(tx);
    const id = input.id ?? randomUUID();
    const already = types.find((t) => t.id === id);
    if (already) return { ...shown(already), added: false };
    checkFields(types, input);
    const [created] = await tx
      .insert(accountTypes)
      .values({
        id,
        name: input.name,
        pluralName: input.pluralName,
        buildsOnId: input.buildsOnId ?? null,
        sortOrder: Math.max(0, ...types.map((t) => t.sortOrder)) + 1,
      })
      .returning();
    return { ...shown(created), added: true };
  },
  audit: (_input, type) =>
    type.added ? audit("Added an account type", type) : null,
});

/**
 * What saving this change to a type's "Builds on" would change for its
 * members, for the form to ask first. Refuses what saving would.
 */
export const readBuildsOnChange = defineRead({
  input: z.object({ id: z.uuid(), ...fields }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db, actor, input }) => {
    const types = await liveTypes(db);
    const self = types.find((t) => t.id === input.id);
    if (!self) throw new NotFound("That account type");
    checkFields(types, input, self);
    return buildsOnChange(db, await loadAccess(db, actor.memberId), {
      id: input.id,
      buildsOnId: input.buildsOnId ?? null,
    });
  },
});

export const editAccountType = defineAction({
  name: "account-types.edit",
  input: z.object({ id: z.uuid(), ...fields }),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const types = await lockTypes(tx);
    const self = types.find((t) => t.id === input.id);
    if (!self) throw new NotFound("That account type");
    checkFields(types, input, self);
    const buildsOnId = input.buildsOnId ?? null;
    const save = async () => {
      const [saved] = await tx
        .update(accountTypes)
        .set({ name: input.name, pluralName: input.pluralName, buildsOnId })
        .where(eq(accountTypes.id, input.id))
        .returning();
      return shown(saved);
    };
    // Dues are inherited, so what the type builds on decides what members owe.
    return buildsOnId === self.buildsOnId ? save() : followBuildsOn(tx, save);
  },
  audit: (_input, type) => audit("Changed an account type", type),
});

/** Moves an account type one place up or down; the roster's tabs follow. */
export const moveAccountType = defineAction({
  name: "account-types.move",
  input: z.object({ id: z.uuid(), direction }),
  permission: PERMISSION,
  feature: FEATURE,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const types = await lockTypes(tx);
    const from = types.findIndex((t) => t.id === input.id);
    if (from === -1) throw new NotFound("That account type");
    const to = from + (input.direction === "up" ? -1 : 1);
    if (to < 0 || to >= types.length) {
      throw new InvalidInput(
        "direction",
        `It's already ${input.direction === "up" ? "first" : "last"}.`,
      );
    }
    const order = [...types];
    [order[from], order[to]] = [order[to], order[from]];
    // Written out whole, so places that were equal can't stay tied.
    for (const [i, t] of order.entries()) {
      if (t.sortOrder !== i + 1) {
        await tx
          .update(accountTypes)
          .set({ sortOrder: i + 1 })
          .where(eq(accountTypes.id, t.id));
      }
    }
    return shown(types[from]);
  },
  audit: (_input, type) => audit("Moved an account type", type),
});

/**
 * Deletes an account type nobody has this term and no other type builds on.
 * It's only marked deleted, so past terms keep their members' records; what
 * was given to it (roles, feature switches) goes.
 */
export const deleteAccountType = defineAction({
  name: "account-types.delete",
  input: z.object({ id: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    const types = await lockTypes(tx, "update");
    const type = types.find((t) => t.id === input.id);
    if (!type) throw new NotFound("That account type");

    const refusal = async (termId?: string, when?: string) => {
      const memberCount = (await memberCounts(tx, termId)).get(type.id) ?? 0;
      return deleteRefusal({ ...type, memberCount }, types, when);
    };
    let why = await refusal();
    // A term that hasn't ended can have its account types already: deleting
    // one would leave those members without a type when it starts.
    const today = chapterToday((await getChapterSettings(tx)).timeZone);
    for (const term of (await listTerms(tx)).reverse()) {
      if (why) break;
      if (term.endsOn >= today) {
        why = await refusal(term.id, `in ${term.name}`);
      }
    }
    if (why) throw new InvalidInput("id", why);

    await tx
      .update(accountTypes)
      .set({ deletedAt: now() })
      .where(and(eq(accountTypes.id, type.id), isNull(accountTypes.deletedAt)));
    await tx.delete(grants).where(eq(grants.accountTypeId, type.id));
    await tx
      .delete(featureSwitchAudience)
      .where(eq(featureSwitchAudience.accountTypeId, type.id));
    // The ones after it close the gap.
    for (const [i, t] of types.filter((t) => t.id !== type.id).entries()) {
      if (t.sortOrder !== i + 1) {
        await tx
          .update(accountTypes)
          .set({ sortOrder: i + 1 })
          .where(eq(accountTypes.id, t.id));
      }
    }
    return { id: type.id, name: type.name };
  },
  audit: (_input, type) => audit("Deleted an account type", type),
});
