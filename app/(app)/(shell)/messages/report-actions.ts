"use server";

import { reportMessage } from "@/server/actions/message-reports";
import { getDb } from "@/server/db";
import { reportedByMe } from "@/server/message-reports";
import { getRequestActor } from "@/server/request";

// What a live Messages service answers `report` and `reported` with.

export async function sendReport(input: unknown) {
  return reportMessage(getDb(), await getRequestActor(), input);
}

export async function readReported() {
  return reportedByMe(getDb(), await getRequestActor(), {});
}
