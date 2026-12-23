"use server";

import { refresh } from "next/cache";
import { savePreference } from "@/server/actions/preferences";
import { setRecordMyVisits } from "@/server/actions/privacy";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

export async function recordMyVisits(input: unknown) {
  const result = await setRecordMyVisits(
    getDb(),
    await getRequestActor(),
    input,
  );
  // Re-reads the recording settings, so a recording in progress stops now.
  if (result.ok) refresh();
  return result;
}

export async function saveMessagesPrivacy(value: unknown) {
  return savePreference(getDb(), await getRequestActor(), {
    name: "messages",
    value,
  });
}
