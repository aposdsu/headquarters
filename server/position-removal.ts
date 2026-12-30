import {
  and,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  ne,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  calendarAudiences,
  calendarEditors,
  calendars,
  chapterSettings,
  endedPositionHoldings,
  featureSwitchAudience,
  featureSwitches,
  grants,
  positionHolders,
  positionOverrides,
  positionTransitions,
  profileFields,
  roles,
  tasks,
  terms,
  termStartChoices,
} from "./db/schema.ts";
import {
  chatPicksOf,
  putBackChatPicks,
  type ChatPicks,
} from "./messages/chapter-chats.ts";
import { keepEnded } from "./position-holdings.ts";
import { openTerms } from "./position-terms.ts";
import { PRESIDENT_ROW, TREASURER_ROW } from "./setup.ts";
import { termToCopy } from "./term-source.ts";
import { dayThatCounts } from "./terms.ts";

// What disabling or deleting a position takes away, and putting it back.
// Chapter chats leave out a position that's gone by themselves, when their
// people are brought in step after the change; this only remembers which they
// were.

/** Every position that has a holder on record, in any term. */
export async function heldEver(
  db: Database,
  positionIds: string[],
): Promise<Set<string>> {
  if (!positionIds.length) return new Set();
  const held = await db
    .selectDistinct({ id: positionHolders.positionId })
    .from(positionHolders)
    .where(inArray(positionHolders.positionId, positionIds));
  const ended = await db
    .selectDistinct({ id: endedPositionHoldings.positionId })
    .from(endedPositionHoldings)
    .where(inArray(endedPositionHoldings.positionId, positionIds));
  return new Set([...held, ...ended].map((r) => r.id));
}

/** What a position was given, by the rows that said so. */
export type Given = {
  grants: (typeof grants.$inferSelect)[];
  /** What was chosen about those grants for a term that hasn't started. */
  choices: (typeof termStartChoices.$inferSelect)[];
  overrides: (typeof positionOverrides.$inferSelect)[];
  switches: (typeof featureSwitchAudience.$inferSelect)[];
  editors: (typeof calendarEditors.$inferSelect)[];
  audiences: (typeof calendarAudiences.$inferSelect)[];
  chats: ChatPicks;
  /** Profile fields that show their answers to it. */
  fieldIds: string[];
  /** Chapter settings that chose it. */
  settings: string[];
};

const FIELD_POSITIONS = sql`array['positionIds']`;

/** Takes away what was given to a position, and answers what that was. */
export async function dropGiven(
  tx: Database,
  positionId: string,
): Promise<Given> {
  const chats = await chatPicksOf(tx, positionId);
  const choices = await tx
    .select()
    .from(termStartChoices)
    .where(
      inArray(
        termStartChoices.grantId,
        tx
          .select({ id: grants.id })
          .from(grants)
          .where(eq(grants.positionId, positionId)),
      ),
    );
  const given: Given = {
    chats,
    choices,
    grants: await tx
      .delete(grants)
      .where(eq(grants.positionId, positionId))
      .returning(),
    overrides: await tx
      .delete(positionOverrides)
      .where(eq(positionOverrides.positionId, positionId))
      .returning(),
    switches: await tx
      .delete(featureSwitchAudience)
      .where(eq(featureSwitchAudience.positionId, positionId))
      .returning(),
    editors: await tx
      .delete(calendarEditors)
      .where(eq(calendarEditors.positionId, positionId))
      .returning(),
    audiences: await tx
      .select()
      .from(calendarAudiences)
      .where(eq(calendarAudiences.positionId, positionId)),
    // One left with nobody stays that way: it never opens to everyone.
    fieldIds: (
      await tx
        .update(profileFields)
        .set({
          audience: sql`jsonb_set(${profileFields.audience}, ${FIELD_POSITIONS}, (${profileFields.audience}->'positionIds') - ${positionId}::text)`,
        })
        .where(
          sql`${profileFields.audience}->'positionIds' @> to_jsonb(${positionId}::text)`,
        )
        .returning({ id: profileFields.id })
    ).map((f) => f.id),
    settings: (
      await tx
        .delete(chapterSettings)
        .where(
          and(
            inArray(chapterSettings.name, [TREASURER_ROW, PRESIDENT_ROW]),
            eq(chapterSettings.value, positionId),
          ),
        )
        .returning({ name: chapterSettings.name })
    ).map((r) => r.name),
  };
  // A calendar with no rows is for everyone, so the last one stays, for nobody.
  const other = alias(calendarAudiences, "other");
  await tx.delete(calendarAudiences).where(
    and(
      eq(calendarAudiences.positionId, positionId),
      exists(
        tx
          .select({ id: other.id })
          .from(other)
          .where(
            and(
              eq(other.calendarId, calendarAudiences.calendarId),
              ne(other.id, calendarAudiences.id),
            ),
          ),
      ),
    ),
  );
  await tx
    .update(calendarAudiences)
    .set({ positionId: null, nobody: true })
    .where(eq(calendarAudiences.positionId, positionId));
  return given;
}

/** `rows` whose id in `column` still exists in its table. */
async function stillThere<R>(
  tx: Database,
  table: typeof calendars | typeof roles,
  rows: R[],
  id: (row: R) => string,
): Promise<R[]> {
  if (!rows.length) return [];
  const found = await tx
    .select({ id: table.id })
    .from(table)
    .where(inArray(table.id, rows.map(id)));
  const there = new Set(found.map((r) => r.id));
  return rows.filter((r) => there.has(id(r)));
}

/**
 * Puts back what `dropGiven` took away. Anything it was given for that's gone
 * since is left out, and what someone else chose since stays. It's read from
 * the database as JSON, so its times are text.
 */
export async function putBackGiven(
  tx: Database,
  positionId: string,
  given: Given,
) {
  const back = await stillThere(tx, roles, given.grants, (g) => g.roleId);
  if (back.length) {
    await tx
      .insert(grants)
      .values(back.map((g) => ({ ...g, createdAt: new Date(g.createdAt) })))
      .onConflictDoNothing();
  }
  for (const choice of given.choices) {
    if (!(await tx.$count(grants, eq(grants.id, choice.grantId!)))) continue;
    await tx.insert(termStartChoices).values(choice).onConflictDoNothing();
  }
  if (given.overrides.length) {
    await tx
      .insert(positionOverrides)
      .values(given.overrides.map((o) => ({ ...o, setAt: new Date(o.setAt) })))
      .onConflictDoNothing();
  }
  for (const row of given.switches) {
    const there = await tx.$count(
      featureSwitches,
      eq(featureSwitches.name, row.switchName),
    );
    if (there) {
      await tx.insert(featureSwitchAudience).values(row).onConflictDoNothing();
    }
  }
  const editors = await stillThere(
    tx,
    calendars,
    given.editors,
    (e) => e.calendarId,
  );
  if (editors.length) {
    await tx.insert(calendarEditors).values(editors).onConflictDoNothing();
  }
  for (const row of given.audiences) {
    const now = await tx
      .select()
      .from(calendarAudiences)
      .where(eq(calendarAudiences.calendarId, row.calendarId));
    // No rows: someone has opened it to everyone since.
    if (now.some((r) => r.id === row.id)) {
      await tx
        .update(calendarAudiences)
        .set({ positionId, nobody: false })
        .where(eq(calendarAudiences.id, row.id));
    } else if (now.length) {
      await tx.insert(calendarAudiences).values(row);
    }
  }
  if (given.settings.length) {
    await tx
      .insert(chapterSettings)
      .values(given.settings.map((name) => ({ name, value: positionId })))
      .onConflictDoNothing();
  }
  if (given.fieldIds.length) {
    await tx
      .update(profileFields)
      .set({
        audience: sql`jsonb_set(${profileFields.audience}, ${FIELD_POSITIONS}, (${profileFields.audience}->'positionIds') || to_jsonb(${positionId}::text))`,
      })
      .where(inArray(profileFields.id, given.fieldIds));
  }
  await putBackChatPicks(tx, given.chats);
}

/**
 * Takes everyone off a position that's been disabled, this term and later, and
 * cancels a hand-over that hasn't finished. That they held it until today is
 * kept. Answers who came off.
 */
export async function takeEveryoneOff(
  tx: Database,
  positionId: string,
): Promise<string[]> {
  const open = (await openTerms(tx)).map((t) => t.id);
  if (!open.length) return [];
  const gone = await tx
    .delete(positionHolders)
    .where(
      and(
        eq(positionHolders.positionId, positionId),
        inArray(positionHolders.termId, open),
      ),
    )
    .returning();
  await keepEnded(tx, gone, undefined, { positionDisabled: true });
  await dropHandOvers(
    tx,
    and(
      eq(positionTransitions.positionId, positionId),
      inArray(positionTransitions.toTermId, open),
      isNull(positionTransitions.completedAt),
    )!,
  );
  return [...new Set(gone.map((h) => h.memberId))];
}

/** Deletes hand-overs with their tasks, which everything about them goes with. */
async function dropHandOvers(tx: Database, which: SQL) {
  await tx
    .delete(tasks)
    .where(
      inArray(
        tasks.id,
        tx
          .select({ id: positionTransitions.taskId })
          .from(positionTransitions)
          .where(which),
      ),
    );
}

/**
 * Leaves a position that's being enabled with nothing it had before: what an
 * older version left when it was deleted goes too. Between terms its last
 * holders would still be reached, and carry over to the next one, so they're
 * only on its record from now on.
 */
export async function startEmpty(tx: Database, positionId: string) {
  await dropGiven(tx, positionId);
  await takeEveryoneOff(tx, positionId);
  const today = chapterToday((await getChapterSettings(tx)).timeZone);
  const copied = await termToCopy(tx);
  const counts = await dayThatCounts(tx);
  const last = [
    ...(typeof copied === "object" ? [copied.id] : []),
    ...(counts ? [counts.termId] : []),
  ];
  if (last.length) {
    await tx
      .update(positionHolders)
      .set({ recordOnly: true })
      .where(
        and(
          eq(positionHolders.positionId, positionId),
          inArray(positionHolders.termId, last),
        ),
      );
  }
  // One finished early would give the position to whoever is named for that
  // term as soon as they are.
  await dropHandOvers(
    tx,
    and(
      eq(positionTransitions.positionId, positionId),
      inArray(
        positionTransitions.toTermId,
        tx
          .select({ id: terms.id })
          .from(terms)
          .where(gt(terms.startsOn, today)),
      ),
    )!,
  );
}
