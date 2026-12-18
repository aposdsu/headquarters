"use server";

import { refresh } from "next/cache";
import {
  checkInByPhoto,
  scanCheckIn,
  checkInByCode,
} from "@/server/actions/check-in";
import { confirmUpload, requestUpload } from "@/server/actions/files";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

/** Checks the member in with the pass their scan gave them and where they are. */
export async function checkInHere(input: unknown) {
  return scanCheckIn(getDb(), await getRequestActor(), input);
}

/** Checks the member in with the code they typed. */
export async function typeCode(input: unknown) {
  const result = await checkInByCode(getDb(), await getRequestActor(), input);
  // The event page under the sheet now says they're checked in.
  if (result.ok && "id" in result.data) refresh();
  return result;
}

/** A link to upload a check-in photo for an event. */
export async function startCheckInPhoto(
  eventId: string,
  file: { contentType: string; size: number },
) {
  return requestUpload(getDb(), await getRequestActor(), {
    kind: "check-in-photo",
    contentType: file.contentType,
    size: file.size,
    belongsToType: "event",
    belongsToId: eventId,
  });
}

/** Marks a check-in photo's upload as finished. */
export async function finishCheckInPhoto(fileId: string) {
  return confirmUpload(getDb(), await getRequestActor(), { fileId });
}

/** Checks the member in with the photo they've uploaded. */
export async function sendCheckInPhoto(input: unknown) {
  return checkInByPhoto(getDb(), await getRequestActor(), input);
}
