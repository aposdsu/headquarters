"use server";

import { getDb } from "@/server/db";
import { openNewEmail, type NewEmailAnswer } from "@/server/system-admin-email";

/** Opens the link to a new sign-in email, from the page the link leads to. */
export async function openNewEmailLink(token: string): Promise<NewEmailAnswer> {
  return openNewEmail(getDb(), String(token));
}
