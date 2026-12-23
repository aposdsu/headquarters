import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { eventFiles, events, storedFiles } from "../db/schema.ts";
import { attachEventFiles, newEventFiles } from "../event-files.ts";
import { canEditEvent, getEvent, runsEvent } from "../events.ts";
import { checkLinkToAdd, recheckLinkToAdd } from "../links/previews.ts";
import { loadAccess } from "../permissions/check.ts";
import { removeStoredFileAfterCommit } from "../storage/files.ts";
import { defineAction, NotFound, type Action, type Actor } from "./define.ts";
import { eventRefusal } from "./event-refusal.ts";

// Adding and removing an event's files, by whoever may edit the event. The
// event form adds the files chosen while it's open when it saves (createEvent
// and updateEvent); the event page adds them at once.

const FEATURE = "events";

/** Whether a link opens for anyone, and what HQ read about it. */
export const checkEventFileLink = checkLinkToAdd;

/**
 * Runs an action that adds files after checking again, outside its
 * transaction, each link that hasn't passed within the hour; the action then
 * adds only links whose check passed.
 */
export function withCheckedLinks<T>(action: Action<T>): Action<T> {
  return async (db, actor, raw) => {
    const files = newEventFiles.safeParse(
      (raw as { files?: unknown } | null)?.files,
    );
    if (actor && files.success) {
      for (const file of files.data) {
        if (file.type === "link") {
          await recheckLinkToAdd(db, actor.memberId, file.url);
        }
      }
    }
    return action(db, actor, raw);
  };
}

/** The event, locked for the change, refusing anyone who neither runs nor may edit it. */
async function editable(tx: Database, actor: Actor, id: string) {
  await tx
    .select({ id: events.id })
    .from(events)
    .where(eq(events.id, id))
    .for("update");
  const event = await getEvent(tx, id);
  const access = await loadAccess(tx, actor.memberId);
  if (!event || !(runsEvent(access, event) || canEditEvent(access, event))) {
    throw eventRefusal(access, event);
  }
  return event;
}

export const addEventFiles = withCheckedLinks(
  defineAction({
    name: "events.add-files",
    input: z.object({ eventId: z.uuid(), files: newEventFiles.min(1) }),
    // Whoever may edit the event; checked against it in `run`.
    permission: "any-member",
    feature: FEATURE,
    run: async ({ tx, actor, input }) => {
      const event = await editable(tx, actor, input.eventId);
      const added = await attachEventFiles(
        tx,
        actor,
        event.id,
        input.files,
        event.starts,
      );
      return { eventId: event.id, added };
    },
    audit: (_input, { added }) =>
      added.map((file) => ({
        summary: "Added a file to an event",
        recordType: "event_file",
        recordId: file.id,
        recordName: file.name,
      })),
  }),
);

/** Deletes an upload of the member's own that never joined an event. */
export const discardEventUpload = defineAction({
  name: "events.discard-upload",
  input: z.object({ fileId: z.uuid() }),
  // Only its uploader; checked below.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    // Locked first: adding it to an event at the same time waits, or is done
    // by the time the event files are read.
    const [file] = await tx
      .select()
      .from(storedFiles)
      .where(
        and(
          eq(storedFiles.id, input.fileId),
          eq(storedFiles.kind, "event-file"),
          eq(storedFiles.uploadedBy, actor.memberId),
          isNull(storedFiles.deletedAt),
        ),
      )
      .for("update");
    const [joined] = await tx
      .select({ id: eventFiles.id })
      .from(eventFiles)
      .where(eq(eventFiles.storedFileId, input.fileId));
    if (!file || joined) throw new NotFound("That upload");
    await removeStoredFileAfterCommit(
      tx,
      file,
      actor.memberId,
      "Not added to an event",
    );
    return { fileId: file.id };
  },
  audit: (_input, file) => ({
    summary: "Deleted a stored file",
    recordType: "stored_file",
    recordId: file.fileId,
    recordName: "event-file",
  }),
});

export const removeEventFile = defineAction({
  name: "events.remove-file",
  input: z.object({ eventId: z.uuid(), id: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    await editable(tx, actor, input.eventId);
    const [file] = await tx
      .select()
      .from(eventFiles)
      .where(
        and(eq(eventFiles.id, input.id), eq(eventFiles.eventId, input.eventId)),
      );
    if (!file) throw new NotFound("That file");
    await tx.delete(eventFiles).where(eq(eventFiles.id, file.id));
    // An upload is deleted from storage; a link just leaves the event.
    if (file.storedFileId) {
      const [stored] = await tx
        .select()
        .from(storedFiles)
        .where(eq(storedFiles.id, file.storedFileId));
      if (stored && !stored.deletedAt) {
        await removeStoredFileAfterCommit(
          tx,
          stored,
          actor.memberId,
          "Removed from an event",
        );
      }
    }
    return { id: file.id, name: file.name };
  },
  audit: (_input, file) => ({
    summary: "Removed a file from an event",
    recordType: "event_file",
    recordId: file.id,
    recordName: file.name,
  }),
});
