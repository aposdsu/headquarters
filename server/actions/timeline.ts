import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { memberNotes, members } from "../db/schema.ts";
import { holdMembership } from "../members/lock.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { loadTimeline } from "../members/timeline.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { defineAction, defineRead, Forbidden, NotFound } from "./define.ts";

/** The member a note is about, held so it can't outlast their account. */
async function named(tx: Database, memberId: string) {
  await holdMembership(tx, [memberId]);
  const [member] = await tx
    .select({ ...memberNameColumns, deletedAt: members.deletedAt })
    .from(members)
    .where(eq(members.id, memberId));
  if (!member || member.deletedAt) throw new NotFound("That member");
  return { id: memberId, name: memberName(member) };
}

/** A member's timeline, with notes only for someone who manages the roster. */
export const memberTimeline = defineRead({
  input: z.object({ memberId: z.uuid() }),
  permission: "any-member",
  feature: "member-timeline",
  run: async ({ db, actor, input }) => {
    const access = await loadAccess(db, actor.memberId);
    const terms = await loadTimeline(db, input.memberId, {
      memberId: actor.memberId,
      managesRoster: can(access, "manage-the-roster"),
    });
    if (!terms) throw new NotFound("That member");
    return terms;
  },
});

/** Adds a dated note to a member's timeline. */
export const addTimelineNote = defineAction({
  name: "members.add-note",
  input: z.object({
    // Made by the form, so a retry saves one note.
    id: z.uuid().default(() => crypto.randomUUID()),
    memberId: z.uuid(),
    date: z.iso.date("Choose a date."),
    note: z
      .string()
      .trim()
      .min(1, "Write a note.")
      .max(2000, "Keep the note under 2,000 characters."),
  }),
  permission: "manage-the-roster",
  feature: "member-timeline",
  once: (input) => input,
  run: async ({ tx, actor, input }) => {
    const member = await named(tx, input.memberId);
    const added = await tx
      .insert(memberNotes)
      .values({
        id: input.id,
        memberId: member.id,
        authorId: actor.memberId,
        notedOn: input.date,
        body: input.note,
      })
      .onConflictDoNothing()
      .returning({ id: memberNotes.id });
    return { id: input.id, member: added.length ? member : null };
  },
  audit: (_input, { member }) =>
    member && {
      summary: "Added a note to a member's timeline",
      recordType: "member",
      recordId: member.id,
      recordName: member.name,
    },
});

/** Deletes a note, for the officer who wrote it. */
export const deleteTimelineNote = defineAction({
  name: "members.delete-note",
  input: z.object({ noteId: z.uuid() }),
  permission: "manage-the-roster",
  feature: "member-timeline",
  run: async ({ tx, actor, input }) => {
    const [note] = await tx
      .select({
        memberId: memberNotes.memberId,
        authorId: memberNotes.authorId,
      })
      .from(memberNotes)
      .where(eq(memberNotes.id, input.noteId));
    if (!note) throw new NotFound("That note");
    if (note.authorId !== actor.memberId) throw new Forbidden();
    await tx.delete(memberNotes).where(eq(memberNotes.id, input.noteId));
    return named(tx, note.memberId);
  },
  audit: (_input, member) => ({
    summary: "Deleted a note from a member's timeline",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});
