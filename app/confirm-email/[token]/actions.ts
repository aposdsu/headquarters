"use server";

import { headers } from "next/headers";
import { confirmEmailChange } from "@/server/actions/email-change";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { getSignedInTwoStep } from "@/server/session";

/**
 * Opens a sign-in email link, and says whether someone is signed in here. This
 * browser's session and push (`device`) stay when the member's others end.
 */
export async function confirmLink(token: string, device?: string) {
  const here = await getSignedInTwoStep(await headers());
  const result = await confirmEmailChange(
    getDb(),
    token,
    here ? { sessionId: here.sessionId, device } : {},
  );
  return { ...result, signedIn: (await getRequestActor()) !== null };
}
