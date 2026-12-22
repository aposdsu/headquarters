"use server";

import { refresh } from "next/cache";
import {
  linkMinutes,
  turnOnMinutesSharing,
  unlinkMinutes,
} from "@/server/actions/event-minutes";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The Minutes box's calls. The check of a link is a route
// (app/api/event-minutes/check).

export async function turnOnSharing(input: unknown) {
  return turnOnMinutesSharing(getDb(), await getRequestActor(), input);
}

export async function link(input: unknown) {
  const result = await linkMinutes(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function unlink(input: unknown) {
  const result = await unlinkMinutes(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}
