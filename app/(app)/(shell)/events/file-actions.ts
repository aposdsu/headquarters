"use server";

import { refresh } from "next/cache";
import {
  addEventFiles,
  checkEventFileLink,
  removeEventFile,
} from "@/server/actions/event-files";
import {
  confirmUpload,
  deleteFile,
  requestUpload,
} from "@/server/actions/files";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The Add file dialog's and the Files box's calls, for the event form and
// the event page.

/** A link to upload one of an event's files. */
export async function startEventFileUpload(
  eventId: string,
  file: { contentType: string; size: number },
) {
  return requestUpload(getDb(), await getRequestActor(), {
    kind: "event-file",
    contentType: file.contentType,
    size: file.size,
    belongsToType: "event",
    belongsToId: eventId,
  });
}

/** Marks an event file's upload as finished. */
export async function finishEventFileUpload(fileId: string) {
  return confirmUpload(getDb(), await getRequestActor(), { fileId });
}

/** Deletes an upload that never joined the event. */
export async function discardEventFileUpload(fileId: string) {
  return deleteFile(getDb(), await getRequestActor(), {
    fileId,
    reason: "Not added to an event",
  });
}

/** Whether a link opens for anyone, and what HQ read about it. */
export async function checkEventLink(url: string) {
  return checkEventFileLink(getDb(), await getRequestActor(), { url });
}

/** Adds files to a saved event from its page. */
export async function addFilesToEvent(input: unknown) {
  const result = await addEventFiles(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

/** Removes one of a saved event's files; an upload is deleted. */
export async function removeFileFromEvent(input: unknown) {
  const result = await removeEventFile(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}
