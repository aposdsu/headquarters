"use server";

import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { setGoogleAddresses } from "@/server/actions/google-connection";
import { getDb } from "@/server/db";
import {
  CALLBACK_PATH,
  CONNECT_COOKIE,
  consentUrl,
  expectedAddress,
  GOOGLE_PAGE,
} from "@/server/google/connect";
import { mayManageGoogle } from "@/server/google/guard";
import { GOOGLE_ACCOUNT_IDS, googleKeyWorks } from "@/server/google/tokens";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { deliverSoon } from "@/server/jobs/outbox";
import { appUrl } from "@/server/jobs/qstash";

/** Saves the addresses the app's Google accounts must be signed in as. */
export async function saveGoogleAddresses(input: unknown) {
  const result = await setGoogleAddresses(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) {
    const { emails, calendarChanges } = result.data.waiting;
    if (emails + calendarChanges > 0) await deliverSoon();
    refresh();
  }
  return result;
}

/**
 * Sends an admin to Google's permission screen for one of HQ's accounts.
 * Google brings them back to /api/google/callback, which finishes it. The
 * way back is checked against a one-time value kept in this browser.
 */
export async function startGoogleConnect(formData: FormData): Promise<void> {
  const account = z.enum(GOOGLE_ACCOUNT_IDS).safeParse(formData.get("account"));
  const db = getDb();
  if (
    !account.success ||
    !(await mayManageGoogle(db, await getRequestAccess()))
  )
    redirect(GOOGLE_PAGE);

  // Without the internal project's sign-in client (a preview, say), Google
  // would only show its own error page. Without the key, HQ couldn't save what
  // Google gives it.
  if (!process.env.GOOGLE_INTERNAL_CLIENT_ID || !googleKeyWorks())
    redirect(`${GOOGLE_PAGE}?result=failed`);

  const nonce = randomUUID();
  (await cookies()).set(CONNECT_COOKIE, `${nonce}.${account.data}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: (await headers()).get("x-forwarded-proto") === "https",
    path: "/api/google",
    maxAge: 600,
  });
  const address = await expectedAddress(db, account.data);
  if (!address) redirect(`${GOOGLE_PAGE}?result=failed`);
  redirect(
    consentUrl({
      state: nonce,
      redirectUri: appUrl(CALLBACK_PATH),
      account: account.data,
      address,
    }),
  );
}
