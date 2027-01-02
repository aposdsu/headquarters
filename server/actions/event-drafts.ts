import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { eventDrafts, events } from "../db/schema.ts";
import {
  countDraftFiles,
  draftFiles,
  getEventDraft,
  lockDraftId,
} from "../event-drafts.ts";
import { suggestableCalendarIds } from "../calendar-suggesters.ts";
import { editsACalendar, loadAccess } from "../permissions/check.ts";
import { removeStoredFileAfterCommit } from "../storage/files.ts";
import { defineAction, defineRead, Forbidden, NotFound } from "./define.ts";

const FEATURE = "events";

/** The most a draft's form can hold, so one can't fill the database. */
const FORM_MAX = 200_000;

const form = z
  .record(z.string(), z.unknown())
  .refine((f) => JSON.stringify(f).length <= FORM_MAX);

/**
 * Saves a new event's form as the member's draft, making it on the first save.
 * Whoever may add or suggest events may keep drafts; they're only ever the
 * maker's.
 */
export const saveEventDraft = defineAction({
  name: "event-drafts.save",
  input: z.object({ id: z.uuid(), form }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const access = await loadAccess(tx, actor.memberId);
    if (
      !editsACalendar(access) &&
      (await suggestableCalendarIds(tx, access)).size === 0
    ) {
      throw new Forbidden();
    }
    await lockDraftId(tx, input.id);
    // Once the event is made, the draft is gone and stays gone.
    const [made] = await tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.id, input.id));
    if (made) {
      await dropDraftOfEvent(tx, actor.memberId, input.id);
      return { saved: false as const };
    }
    const [other] = await tx
      .select({ memberId: eventDrafts.memberId })
      .from(eventDrafts)
      .where(eq(eventDrafts.id, input.id));
    if (other && other.memberId !== actor.memberId) throw new NotFound("Draft");
    const at = now();
    await tx
      .insert(eventDrafts)
      .values({
        id: input.id,
        memberId: actor.memberId,
        form: input.form,
        createdAt: at,
        updatedAt: at,
      })
      .onConflictDoUpdate({
        target: eventDrafts.id,
        set: { form: input.form, updatedAt: at },
      });
    return { saved: true as const, savedAt: at.toISOString() };
  },
  // Saved every few seconds as the form is filled in, so not each one.
  audit: () => null,
});

/** Throws the draft away, with the pictures and files added to it. */
export const discardEventDraft = defineAction({
  name: "event-drafts.discard",
  input: z.object({ id: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    await lockDraftId(tx, input.id);
    const [draft] = await tx
      .select({ id: eventDrafts.id, form: eventDrafts.form })
      .from(eventDrafts)
      .where(
        and(
          eq(eventDrafts.id, input.id),
          eq(eventDrafts.memberId, actor.memberId),
        ),
      )
      .for("update");
    if (!draft) throw new NotFound("Draft");
    for (const file of await draftFiles(tx, [draft.id])) {
      // The objects go once this commits, so a refusal leaves none gone.
      await removeStoredFileAfterCommit(
        tx,
        file,
        actor.memberId,
        "Its draft was discarded",
      );
    }
    await tx.delete(eventDrafts).where(eq(eventDrafts.id, draft.id));
    const title = typeof draft.form.title === "string" ? draft.form.title : "";
    return { id: draft.id, title: title.trim() || "Untitled event" };
  },
  audit: (_input, draft) => ({
    summary: "Discarded an event draft",
    recordType: "event_draft",
    recordId: draft.id,
    recordName: draft.title,
  }),
});

/** Takes a draft out once its event is made. Its files now belong to the event. */
export async function dropDraftOfEvent(
  tx: Database,
  memberId: string,
  id: string,
): Promise<void> {
  await tx
    .delete(eventDrafts)
    .where(and(eq(eventDrafts.id, id), eq(eventDrafts.memberId, memberId)));
}

/** How many pictures and files are on the draft, for the question about discarding it. */
export const describeEventDraft = defineRead({
  input: z.object({ id: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ db, actor, input }) => {
    if (!(await getEventDraft(db, actor.memberId, input.id))) {
      throw new NotFound("Draft");
    }
    return { files: await countDraftFiles(db, input.id) };
  },
});
