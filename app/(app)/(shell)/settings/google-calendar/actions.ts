"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  addSignedUpEvents,
  disconnectGoogleCalendar,
  setAddSignedUpEvents,
  setGoogleCalendarBusy,
} from "@/server/actions/google-calendar";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { CALENDAR_PROVIDER } from "@/server/google/member-calendar";
import { ADDING_SCOPE, addingSwitchedOn } from "@/server/google/member-copies";
import { getRequestActor } from "@/server/request";

const PAGE = "/settings/google-calendar";

/**
 * Sends the member to Google's permission screen. Better Auth brings them
 * back here: `?connected=1`, or `?error=` with Google's or its own reason.
 * Its hook refuses while `calendar-reading` is off (server/auth.ts).
 */
export async function connectGoogleCalendar(): Promise<void> {
  let url: string | undefined;
  // Without the members project's sign-in client (a preview, say), Google
  // would only show its own error page.
  if (process.env.GOOGLE_MEMBERS_CLIENT_ID)
    try {
      const answer = await getAuth().api.linkSocialAccount({
        headers: await headers(),
        body: {
          provider: CALENDAR_PROVIDER,
          callbackURL: `${PAGE}?connected=1`,
          errorCallbackURL: PAGE,
          // Adding events needs one more permission, asked for only once
          // HQ adds events at all.
          ...((await addingSwitchedOn(getDb()))
            ? { scopes: [ADDING_SCOPE] }
            : {}),
        },
      });
      url = answer.url;
    } catch {
      // Not set up (no client id in this environment) or refused.
    }
  redirect(url ?? `${PAGE}?error=unable_to_link_account`);
}

export async function countGoogleCalendarAsBusy(input: unknown) {
  return setGoogleCalendarBusy(getDb(), await getRequestActor(), input);
}

export async function disconnect() {
  return disconnectGoogleCalendar(getDb(), await getRequestActor(), {});
}

export async function setAdding(input: unknown) {
  return setAddSignedUpEvents(getDb(), await getRequestActor(), input);
}

export async function addAll() {
  return addSignedUpEvents(getDb(), await getRequestActor(), {});
}
