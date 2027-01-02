import { randomUUID } from "node:crypto";
import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { startDayError } from "../../lib/requirements-start.ts";
import { leavesToday, recordsText } from "../../lib/term-changes.ts";
import { shortDate, termRange } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { terms } from "../db/schema.ts";
import { newTermSlug } from "../dues.ts";
import { TERM_REFUSAL } from "../permissions/givers.ts";
import { termUsage } from "../term-records.ts";
import { rememberTerm } from "../term-source.ts";
import { afterTermChange } from "../term-start.ts";
import {
  accessNow,
  changingTerm,
  defineAction,
  defineRead,
  InvalidInput,
  lockLastAdminCheck,
  NotFound,
  type Actor,
  wouldBeRefused,
} from "./define.ts";

// Terms. Naming a term and making
// it current need "change chapter settings"; its dates need "change term
// dates" (admins have both). A term's last day is when its positions' grants
// stop counting, so changing it needs no other work: the permission check
// reads the dates, never which term is marked current. So moving today out of
// a term ends its officers' permissions at once, and needs a yes first.

export { termUsage };

const PERMISSION = "change-chapter-settings";
const DATES = "change-term-dates";

const day = z.iso.date("Enter a date.");
const termName = z
  .string()
  .trim()
  .min(1, "Enter the term's name.")
  .max(40, "Keep the name to 40 characters or fewer.");

/** The term they were told stops being current, and said yes to. */
const replaces = z.uuid().optional();

/** They were told HQ starts the term as soon as it's saved, and said yes. */
const starts = z.boolean().optional();

/**
 * The day requirements start: null while nobody has chosen it. Left out, it
 * stays as it is.
 */
const requirementsStartOn = day.nullable().optional();

function checkStartDay(
  start: string | null,
  term: { startsOn: string; endsOn: string },
) {
  const error = startDayError(start, term);
  if (error) throw new InvalidInput("requirementsStartOn", error);
}

/** "from not chosen to Feb 1, 2027", for the audit log. */
const startDayChange = (before: string | null, after: string | null) =>
  `from ${before ? shortDate(before) : "not chosen"} to ${after ? shortDate(after) : "not chosen"}`;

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

/**
 * Only one term is current: the one that is now is switched off first. That
 * empties its requirements page and fills this one's, so `replaces` has to
 * name it: whoever saves a page opened before it was current hasn't said yes.
 * Call lockTerms first.
 */
async function makeCurrent(tx: Database, termId: string, replaces?: string) {
  const [current] = await tx
    .select({ id: terms.id, name: terms.name })
    .from(terms)
    .where(and(eq(terms.isCurrent, true), ne(terms.id, termId)));
  if (current && current.id !== replaces) {
    throw new InvalidInput(
      "replaces",
      `${current.name} is the current term, and would stop being current.`,
    );
  }
  await tx
    .update(terms)
    .set({ isCurrent: false })
    .where(and(eq(terms.isCurrent, true), ne(terms.id, termId)));
  await tx.update(terms).set({ isCurrent: true }).where(eq(terms.id, termId));
}

/**
 * One change of the current mark at a time, so two people can't each replace
 * the term the other just made current. It's the lock a change of dates takes,
 * and comes before any term's row as it does there, so they never wait for
 * each other.
 */
const lockTerms = lockLastAdminCheck;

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
    requirementsStartOn,
    isCurrent: z.boolean().optional(),
    replaces,
    starts,
  }),
  permission: "change-chapter-settings",
  feature: "chapter-setup",
  // What it writes there is HQ starting the term: it carries over only what
  // last term's holders had, as the admin who switched that on allowed. Their own
  // change to the term goes through `changingTerm`, and anything else added here
  // that writes them has to be checked.
  permissionGiversCheck: false,
  run: async ({ tx, actor, input }) => {
    await lockTerms(tx);
    // Choosing the day takes the same permission here as on a term that exists.
    if (input.requirementsStartOn) await accessNow(tx, actor, DATES);
    await checkNameFree(tx, input.name);
    await checkDates(tx, input.startsOn, input.endsOn);
    const id = randomUUID();
    const slug = await newTermSlug(tx, input.name, id);
    checkStartDay(input.requirementsStartOn ?? null, input);
    const [term] = await changingTerm(
      tx,
      actor,
      PERMISSION,
      TERM_REFUSAL.dates,
      () =>
        tx
          .insert(terms)
          .values({
            id,
            name: input.name,
            slug,
            startsOn: input.startsOn,
            endsOn: input.endsOn,
            requirementsStartOn: input.requirementsStartOn,
          })
          .returning({ id: terms.id, name: terms.name }),
    );
    // First, so it can refuse: starting a term makes it current without asking.
    if (input.isCurrent) await makeCurrent(tx, term.id, input.replaces);
    await afterTermChange(tx, term.id, "created", actor.memberId, input.starts);
    if (input.isCurrent) {
      await afterTermChange(
        tx,
        term.id,
        "made-current",
        actor.memberId,
        input.starts,
      );
    }
    return term;
  },
  audit: (input, term) =>
    audit(
      input.requirementsStartOn
        ? `Created a term whose requirements start on ${shortDate(input.requirementsStartOn)}`
        : "Created a term",
    )(input, term),
});

export const updateTerm = defineAction({
  name: "terms.update",
  input: z.object({
    termId: z.uuid(),
    name: termName.optional(),
    isCurrent: z.boolean().optional(),
    replaces,
    starts,
  }),
  permission: "change-chapter-settings",
  feature: "chapter-setup",
  // What it writes there is HQ starting the term: it carries over only what
  // last term's holders had, as the admin who switched that on allowed. The mark
  // changes nobody's permissions, which go by the dates. Anything else added here
  // that writes them has to be checked.
  permissionGiversCheck: false,
  run: async ({ tx, actor, input }) => {
    if (input.isCurrent) await lockTerms(tx);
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
    // none, requirements would be empty.
    if (input.isCurrent === true) {
      // Permissions go by the dates, so the mark isn't compared.
      await accessNow(tx, actor, PERMISSION);
      await rememberTerm(tx);
      await makeCurrent(tx, term.id, input.replaces);
      if (!term.isCurrent) {
        await afterTermChange(
          tx,
          term.id,
          "made-current",
          actor.memberId,
          input.starts,
        );
      }
    }
    if (input.isCurrent === false && term.isCurrent) {
      throw new InvalidInput(
        "isCurrent",
        "To change the current term, open another term and make that one current.",
      );
    }
    return { id: term.id, name: input.name ?? term.name };
  },
  audit: audit("Changed a term"),
});

type NewDates = { termId: string; startsOn: string; endsOn: string };

async function setDates(tx: Database, actor: Actor, input: NewDates) {
  const { termId, startsOn, endsOn } = input;
  await checkDates(tx, startsOn, endsOn, termId);
  await changingTerm(tx, actor, DATES, TERM_REFUSAL.dates, () =>
    tx.update(terms).set({ startsOn, endsOn }).where(eq(terms.id, termId)),
  );
}

/**
 * Why these dates would be refused for changing who can change permissions, or
 * null. The form reads it before it asks anything about them. Nothing's saved.
 */
export const readDatesRefusal = defineRead({
  input: z.object({ termId: z.uuid(), startsOn: day, endsOn: day }),
  permission: DATES,
  feature: "chapter-setup",
  run: ({ db, actor, input }) =>
    wouldBeRefused(db, async (tx) => {
      await lockLastAdminCheck(tx);
      await setDates(tx, actor, input);
    }),
});

export const changeTermDates = defineAction({
  name: "terms.change-dates",
  input: z.object({
    termId: z.uuid(),
    startsOn: day,
    endsOn: day,
    requirementsStartOn,
    /** They were told officers lose their permissions today, and said yes. */
    confirmed: z.boolean().optional(),
    starts,
  }),
  permission: DATES,
  feature: "chapter-setup",
  // What it writes there is HQ starting the term: it carries over only what
  // last term's holders had, as the admin who switched that on allowed. Their own
  // change to the term goes through `changingTerm`, and anything else added here
  // that writes them has to be checked.
  permissionGiversCheck: false,
  lastAdminCheck: true,
  run: async ({ tx, actor, input }) => {
    const [term] = await tx
      .select({
        id: terms.id,
        name: terms.name,
        startsOn: terms.startsOn,
        endsOn: terms.endsOn,
        requirementsStartOn: terms.requirementsStartOn,
      })
      .from(terms)
      .where(eq(terms.id, input.termId))
      .for("update");
    if (!term) throw new NotFound("That term");
    // Before the question below, so nobody answers one and is then refused.
    await setDates(tx, actor, input);
    const { requirementsStartOn = term.requirementsStartOn } = input;
    checkStartDay(requirementsStartOn, input);
    await tx
      .update(terms)
      .set({ requirementsStartOn })
      .where(eq(terms.id, term.id));
    const datesMoved =
      input.startsOn !== term.startsOn || input.endsOn !== term.endsOn;
    // Nothing else goes by this day, so there's nothing to ask or to start.
    const startDay =
      requirementsStartOn === term.requirementsStartOn
        ? null
        : startDayChange(term.requirementsStartOn, requirementsStartOn);
    if (!datesMoved) return { ...term, datesMoved, startDay };
    const today = chapterToday((await getChapterSettings(tx)).timeZone);
    if (!input.confirmed && leavesToday(term, input, today)) {
      throw new InvalidInput(
        "confirmed",
        `${term.name} won't include today, so officers lose their permissions as soon as you save.`,
      );
    }
    await afterTermChange(
      tx,
      term.id,
      "dates-changed",
      actor.memberId,
      input.starts,
    );
    return { ...term, datesMoved, startDay };
  },
  audit: (input, { startDay, ...term }) =>
    audit(
      !startDay
        ? "Changed a term's dates"
        : term.datesMoved
          ? `Changed a term's dates and when its requirements start, ${startDay}`
          : `Changed when a term's requirements start, ${startDay}`,
    )(input, term),
});

export const deleteTerm = defineAction({
  name: "terms.delete",
  input: z.object({ termId: z.uuid() }),
  permission: "change-chapter-settings",
  feature: "chapter-setup",
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, input }) => {
    await rememberTerm(tx);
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
        `${term.name} can't be deleted. These records belong to it: ${used.map(recordsText).join(", ")}.`,
      );
    }
    await tx.delete(terms).where(eq(terms.id, term.id));
    return { id: term.id, name: term.name };
  },
  audit: audit("Deleted a term"),
});
