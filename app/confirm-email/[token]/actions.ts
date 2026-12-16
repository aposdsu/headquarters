"use server";

import { confirmEmailChange } from "@/server/actions/email-change";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

/** Opens a sign-in email link, and says whether someone is signed in here. */
export async function confirmLink(token: string) {
  const [result, actor] = await Promise.all([
    confirmEmailChange(getDb(), token),
    getRequestActor(),
  ]);
  return { ...result, signedIn: actor !== null };
}
