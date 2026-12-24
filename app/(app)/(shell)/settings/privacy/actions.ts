"use server";

import { refresh } from "next/cache";
import { block, unblock } from "@/server/actions/message-blocks";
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

export async function unblockPerson(input: unknown) {
  return unblock(getDb(), await getRequestActor(), input);
}

/** Undo for the one above. */
export async function blockAgain(input: unknown) {
  return block(getDb(), await getRequestActor(), input);
}

export async function saveMessagesPrivacy(value: unknown) {
  const result = await savePreference(getDb(), await getRequestActor(), {
    name: "messages",
    value,
  });
  // The Messages bar around this page comes or goes at once.
  if (result.ok) refresh();
  return result;
}
