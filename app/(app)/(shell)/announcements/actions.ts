"use server";

import { refresh } from "next/cache";
import {
  deleteAnnouncement,
  postAnnouncement,
  postScheduledAnnouncementNow,
  updateAnnouncement,
} from "@/server/actions/announcements";
import { confirmUpload, requestUpload } from "@/server/actions/files";
import { getDb } from "@/server/db";
import { previewLink } from "@/server/links/previews";
import { getRequestActor } from "@/server/request";

/** Posts or schedules an announcement from the form. */
export async function post(input: unknown) {
  return postAnnouncement(getDb(), await getRequestActor(), input);
}

/** Saves the form's changes to an announcement. */
export async function update(input: unknown) {
  return updateAnnouncement(getDb(), await getRequestActor(), input);
}

/** Posts a scheduled announcement at once. */
export async function postNow(input: unknown) {
  const result = await postScheduledAnnouncementNow(
    getDb(),
    await getRequestActor(),
    input,
  );
  // The page's tabs come back with the answer.
  if (result.ok) refresh();
  return result;
}

/** Deletes an announcement, and its image. */
export async function remove(input: unknown) {
  const result = await deleteAnnouncement(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

/** A pasted link's preview card; null when it has none. */
export async function linkPreview(url: string) {
  const result = await previewLink(getDb(), await getRequestActor(), { url });
  return result.ok ? result.data : null;
}

/** A link to upload the announcement's image. */
export async function startImageUpload(input: unknown) {
  return requestUpload(getDb(), await getRequestActor(), input);
}

/** Marks the image's upload as finished. */
export async function finishImageUpload(input: unknown) {
  return confirmUpload(getDb(), await getRequestActor(), input);
}
