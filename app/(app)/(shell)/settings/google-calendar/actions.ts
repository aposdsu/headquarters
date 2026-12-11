"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  disconnectGoogleCalendar,
  setGoogleCalendarShown,
} from "@/server/actions/google-calendar";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { CALENDAR_PROVIDER } from "@/server/google/member-calendar";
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
        },
      });
      url = answer.url;
    } catch {
      // Not set up (no client id in this environment) or refused.
    }
  redirect(url ?? `${PAGE}?error=unable_to_link_account`);
}

export async function showGoogleCalendar(input: unknown) {
  return setGoogleCalendarShown(getDb(), await getRequestActor(), input);
}

export async function disconnect() {
  return disconnectGoogleCalendar(getDb(), await getRequestActor(), {});
}
