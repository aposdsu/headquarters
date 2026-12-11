"use server";

import { setGoogleCalendarShown } from "@/server/actions/google-calendar";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

/** Shows or hides one of the member's Google calendars in HQ. */
export async function showGoogleCalendar(input: unknown) {
  return setGoogleCalendarShown(getDb(), await getRequestActor(), input);
}
