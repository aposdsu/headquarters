"use server";

import {
  actOnNotification,
  markNotificationsRead,
} from "@/server/actions/notifications";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

/** Marks what the page shows read and records that the member has seen it. */
export async function readNotifications(input: unknown) {
  return markNotificationsRead(getDb(), await getRequestActor(), input);
}

/** Uses one of a row's buttons. */
export async function pressRowButton(input: unknown) {
  return actOnNotification(getDb(), await getRequestActor(), input);
}
