"use server";

import {
  resubscribeEmails,
  unsubscribeEmails,
} from "@/server/actions/notification-settings";
import { getDb } from "@/server/db";

// No session: the signed link says whose emails these are.
export async function turnOffEmails(token: string) {
  return unsubscribeEmails(getDb(), { token });
}

export async function turnEmailsBackOn(token: string) {
  return resubscribeEmails(getDb(), { token });
}
