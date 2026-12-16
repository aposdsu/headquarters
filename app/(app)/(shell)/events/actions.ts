"use server";

import { refresh } from "next/cache";
import {
  createEvent,
  updateEvent,
  volunteerToChair,
} from "@/server/actions/events";
import { confirmUpload, requestUpload } from "@/server/actions/files";
import { setGoogleCalendarShown } from "@/server/actions/google-calendar";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

/** Shows or hides one of the member's Google calendars in HQ. */
export async function showGoogleCalendar(input: unknown) {
  return setGoogleCalendarShown(getDb(), await getRequestActor(), input);
}

/** Creates an event from the event form. */
export async function create(input: unknown) {
  return createEvent(getDb(), await getRequestActor(), input);
}

/** Saves the event form's changes. */
export async function update(input: unknown) {
  return updateEvent(getDb(), await getRequestActor(), input);
}

/** Adds the member as a chair, and signs them up. */
export async function volunteer(input: unknown) {
  const result = await volunteerToChair(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

/** A link to upload an image for an event's description. */
export async function startImageUpload(input: unknown) {
  return requestUpload(getDb(), await getRequestActor(), input);
}

/** Marks a description image's upload as finished. */
export async function finishImageUpload(input: unknown) {
  return confirmUpload(getDb(), await getRequestActor(), input);
}
