"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { getActor } from "@/server/actions/actor";
import { setNotificationChoice } from "@/server/actions/notification-settings";
import { subscribePush, unsubscribePush } from "@/server/actions/push";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { getLiveSession } from "@/server/session";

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
  // Push keeps coming after the session ends, so a device just signed out by a
  // password change can't turn it back on.
  const db = getDb();
  const actor = await getActor(await headers(), db, getLiveSession);
  const result = await subscribePush(db, actor, input);
  if (result.ok) refresh();
  return result;
}

export async function turnOffPush(input: unknown) {
  const result = await unsubscribePush(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}
