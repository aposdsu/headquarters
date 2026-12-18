"use server";

import { refresh } from "next/cache";
import {
  approveClose,
  closeEvent,
  reopenEvent,
  saveDecisions,
} from "@/server/actions/closing";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

/** Saves the closer's decisions as they work through the list. */
export async function decide(input: unknown) {
  return saveDecisions(getDb(), await getRequestActor(), input);
}

/** Closes the event; the page comes back closed or waiting for approval. */
export async function close(input: unknown) {
  const result = await closeEvent(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

/** Approves a close that's waiting. */
export async function approve(input: unknown) {
  const result = await approveClose(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

/** Opens a closed event again, taking back the credit closing gave. */
export async function reopen(input: unknown) {
  const result = await reopenEvent(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}
