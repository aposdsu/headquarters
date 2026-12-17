import { and, count, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { termRange } from "../../lib/term-dates.ts";
import type { Database } from "../db/index.ts";
import {
  credits,
  grants,
  memberAccountTypes,
  positionHolders,
  requirementTerms,
  tasks,
  terms,
} from "../db/schema.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";

// Terms. Naming a term and making
// it current need "change chapter settings"; its dates need "change term
// dates" (admins have both). A term's last day is when its positions' grants
// stop counting, so changing it needs no other work: the permission check
// reads the dates.

const day = z.iso.date("Enter a date.");
const termName = z
  .string()
  .trim()
  .min(1, "Enter the term's name.")
  .max(40, "Keep the name to 40 characters or fewer.");

const NAME_TAKEN = (name: string) => `There's already a term called ${name}.`;

/** Refuses dates that are out of order or overlap another term. */
async function checkDates(
  tx: Database,
  startsOn: string,
  endsOn: string,
  ignoreId?: string,
) {
  if (endsOn < startsOn) {
    throw new InvalidInput("endsOn", "Enter a last day after the first day.");
  }
  const [other] = await tx
    .select()
    .from(terms)
    .where(
      and(
        sql`daterange(${terms.startsOn}, ${terms.endsOn}, '[]') && daterange(${startsOn}::date, ${endsOn}::date, '[]')`,
        ignoreId ? ne(terms.id, ignoreId) : undefined,
      ),
    )
    .limit(1);
  if (other) {
    throw new InvalidInput(
      "endsOn",
      `These dates overlap ${other.name} (${termRange(other.startsOn, other.endsOn)}). Choose dates outside it.`,
    );
  }
}

async function checkNameFree(tx: Database, name: string, ignoreId?: string) {
  const [taken] = await tx
    .select({ id: terms.id })
    .from(terms)
    .where(
      and(
        sql`lower(${terms.name}) = lower(${name})`,
        ignoreId ? ne(terms.id, ignoreId) : undefined,
      ),
    )
    .limit(1);
  if (taken) throw new InvalidInput("name", NAME_TAKEN(name));
}

/** Only one term is current: the others are switched off first. */
async function makeCurrent(tx: Database, termId: string) {
  await tx
    .update(terms)
    .set({ isCurrent: false })
    .where(and(eq(terms.isCurrent, true), ne(terms.id, termId)));
  await tx.update(terms).set({ isCurrent: true }).where(eq(terms.id, termId));
}

const audit = (summary: string) => (_: unknown, term: TermRow) => ({
  summary,
  recordType: "term",
  recordId: term.id,
  recordName: term.name,
});
type TermRow = { id: string; name: string };

export const createTerm = defineAction({
  name: "terms.create",
  input: z.object({
    name: termName,
    startsOn: day,
    endsOn: day,
    isCurrent: z.boolean().optional(),
  }),
  permission: "change-chapter-settings",
  feature: "chapter-setup",
  run: async ({ tx, input }) => {
    await checkNameFree(tx, input.name);
    await checkDates(tx, input.startsOn, input.endsOn);
    const [term] = await tx
      .insert(terms)
      .values({
        name: input.name,
        startsOn: input.startsOn,
        endsOn: input.endsOn,
      })
      .returning({ id: terms.id, name: terms.name });
    if (input.isCurrent) await makeCurrent(tx, term.id);
    return term;
  },
  audit: audit("Created a term"),
});

export const updateTerm = defineAction({
  name: "terms.update",
  input: z.object({
    termId: z.uuid(),
    name: termName.optional(),
    isCurrent: z.boolean().optional(),
  }),
  permission: "change-chapter-settings",
  feature: "chapter-setup",
  run: async ({ tx, input }) => {
    const [term] = await tx
      .select({ id: terms.id, name: terms.name, isCurrent: terms.isCurrent })
      .from(terms)
      .where(eq(terms.id, input.termId))
      .for("update");
    if (!term) throw new NotFound("That term");
    if (input.name !== undefined && input.name !== term.name) {
      await checkNameFree(tx, input.name, term.id);
      await tx
        .update(terms)
        .set({ name: input.name })
        .where(eq(terms.id, term.id));
    }
    // The current term stays current until another is made current: with
    // no current term, "this is the current term" off is already so.
    if (input.isCurrent === true) await makeCurrent(tx, term.id);
    if (input.isCurrent === false && term.isCurrent) {
      await tx
        .update(terms)
        .set({ isCurrent: false })
        .where(eq(terms.id, term.id));
    }
    return { id: term.id, name: input.name ?? term.name };
  },
  audit: audit("Changed a term"),
});

export const changeTermDates = defineAction({
  name: "terms.change-dates",
  input: z.object({ termId: z.uuid(), startsOn: day, endsOn: day }),
  permission: "change-term-dates",
  feature: "chapter-setup",
  lastAdminCheck: true,
  run: async ({ tx, input }) => {
    const [term] = await tx
      .select({ id: terms.id, name: terms.name })
      .from(terms)
      .where(eq(terms.id, input.termId))
      .for("update");
    if (!term) throw new NotFound("That term");
    await checkDates(tx, input.startsOn, input.endsOn, term.id);
    await tx
      .update(terms)
      .set({ startsOn: input.startsOn, endsOn: input.endsOn })
      .where(eq(terms.id, term.id));
    return term;
  },
  audit: audit("Changed a term's dates"),
});

/** What records belong to a term, for the refusal to delete it. */
export async function termUsage(
  db: Database,
  termId: string,
): Promise<{ label: string; count: number }[]> {
  const n = async (
    table:
      | typeof grants
      | typeof positionHolders
      | typeof memberAccountTypes
      | typeof requirementTerms
      | typeof credits
      | typeof tasks,
  ) => {
    const [row] = await db
      .select({ n: count() })
      .from(table)
      .where(eq(table.termId, termId));
    return row.n;
  };
  const rows = [
    { label: "members' account types", count: await n(memberAccountTypes) },
    { label: "positions held", count: await n(positionHolders) },
    { label: "grants", count: await n(grants) },
    // Placeholder copy, like the labels above.
    { label: "requirements", count: await n(requirementTerms) },
    { label: "credits", count: await n(credits) },
    { label: "tasks", count: await n(tasks) },
  ];
  return rows.filter((r) => r.count > 0);
}

export const deleteTerm = defineAction({
  name: "terms.delete",
  input: z.object({ termId: z.uuid() }),
  permission: "change-chapter-settings",
  feature: "chapter-setup",
  lastAdminCheck: true,
  run: async ({ tx, input }) => {
    const [term] = await tx
      .select({ id: terms.id, name: terms.name, isCurrent: terms.isCurrent })
      .from(terms)
      .where(eq(terms.id, input.termId))
      .for("update");
    if (!term) throw new NotFound("That term");
    if (term.isCurrent) {
      throw new InvalidInput("termId", "The current term can't be deleted.");
    }
    const used = await termUsage(tx, term.id);
    if (used.length) {
      throw new InvalidInput(
        "termId",
        `${term.name} can't be deleted. These records belong to it: ${used.map((u) => `${u.count} ${u.label}`).join(", ")}.`,
      );
    }
    await tx.delete(terms).where(eq(terms.id, term.id));
    return { id: term.id, name: term.name };
  },
  audit: audit("Deleted a term"),
});
