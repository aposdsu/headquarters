"use server";

import {
  describeCalendarSharing,
  shareCalendar,
  unshareCalendar,
} from "@/server/actions/calendars";
import { setAddSignedUpEvents } from "@/server/actions/google-calendar";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The share screens' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule).

/** What a calendar's share screen shows. */
export async function readSharing(input: unknown) {
  return describeCalendarSharing(getDb(), await getRequestActor(), input);
}

/** Shares a calendar with one person by email. */
export async function share(input: unknown) {
  return shareCalendar(getDb(), await getRequestActor(), input);
}

/** Stops sharing a calendar with one person. */
export async function stopSharing(input: unknown) {
  return unshareCalendar(getDb(), await getRequestActor(), input);
}

/** Stops HQ adding the events the member signs up for to their Google Calendar. */
export async function turnOffAdding() {
  return setAddSignedUpEvents(getDb(), await getRequestActor(), { on: false });
}
