"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import {
  audienceChoice,
  deleteAnnouncement,
  pinAnnouncement,
  postAnnouncement,
  postScheduledAnnouncementNow,
  updateAnnouncement,
} from "@/server/actions/announcements";
import {
  confirmUpload,
  discardUpload,
  requestUpload,
} from "@/server/actions/files";
import {
  announcementReach,
  type AnnouncementReach,
} from "@/server/announcements";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { previewLink } from "@/server/links/previews";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestActor } from "@/server/request";

/** Posts or schedules an announcement from the form. */
export async function post(input: unknown) {
  return postAnnouncement(getDb(), await getRequestActor(), input);
}

/** Saves the form's changes to an announcement. */
export async function update(input: unknown) {
  return updateAnnouncement(getDb(), await getRequestActor(), input);
}

const reachInput = z.object({
  id: z.uuid().nullable(),
  written: audienceChoice.nullable(),
});

/**
 * Who an announcement goes to and is told of it, before it posts or saves:
 * for `written`, as the form has it, or, without that, the one with `id` as
 * it's saved now.
 */
export async function reachOf(
  input: z.input<typeof reachInput>,
): Promise<
  | { ok: true; data: AnnouncementReach }
  | { ok: false; error: "not-signed-in" | "invalid-input" | "not-found" }
> {
  const access = await getRequestAccess();
  if (!access) return { ok: false, error: "not-signed-in" };
  const parsed = reachInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid-input" };
  const db = getDb();
  if (
    !can(access, "post-announcements") ||
    !(await isOn(db, "announcements", access))
  ) {
    return { ok: false, error: "not-found" };
  }
  const { id, written } = parsed.data;
  const data = await announcementReach(db, access, id, written);
  return data ? { ok: true, data } : { ok: false, error: "not-found" };
}

/** Posts a scheduled announcement at once, if it's still as it was shown. */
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

/** Pins an announcement to the top, or takes it off. */
export async function pin(input: unknown) {
  const result = await pinAnnouncement(getDb(), await getRequestActor(), input);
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

/** Deletes an image uploaded for an announcement that was never saved. */
export async function discardImageUpload(input: unknown) {
  return discardUpload(getDb(), await getRequestActor(), input);
}
