"use server";

import { reportMessage } from "@/server/actions/message-reports";
import { getDb } from "@/server/db";
import { reportedByMe } from "@/server/message-reports";
import { getRequestActor } from "@/server/request";

// Reporting's Server Actions: each calls its action for whoever is signed in,
// which holds every rule.

export async function sendReport(input: unknown) {
  return reportMessage(getDb(), await getRequestActor(), input);
}

export async function readReported() {
  return reportedByMe(getDb(), await getRequestActor(), {});
}
