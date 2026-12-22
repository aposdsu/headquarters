"use server";

import { refresh } from "next/cache";
import { setNotificationChoice } from "@/server/actions/notification-settings";
import { subscribePush, unsubscribePush } from "@/server/actions/push";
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

export async function turnOnPush(input: unknown) {
  const result = await subscribePush(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function turnOffPush(input: unknown) {
  const result = await unsubscribePush(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}
