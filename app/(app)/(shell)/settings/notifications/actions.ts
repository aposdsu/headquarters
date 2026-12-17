"use server";

import { refresh } from "next/cache";
import { setNotificationChoice } from "@/server/actions/notification-settings";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

export async function chooseNotification(input: unknown) {
  const result = await setNotificationChoice(
    getDb(),
    await getRequestActor(),
    input,
  );
  // So coming back to the page shows what was saved.
  if (result.ok) refresh();
  return result;
}
