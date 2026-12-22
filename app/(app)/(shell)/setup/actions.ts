"use server";

import { refresh } from "next/cache";
import {
  chooseLeaders,
  choosePositions,
  finishSetup,
  previewPositions,
} from "@/server/actions/setup";
import { isSignedOut } from "@/lib/signed-out";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The setup checklist's Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule), then refreshes the page and menu.

export async function choose(input: unknown) {
  const result = await chooseLeaders(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function savePositions(input: unknown) {
  const actor = await getRequestActor();
  const result = await choosePositions(getDb(), actor, input);
  if (result.ok) refresh();
  return result;
}

export async function preview(input: unknown) {
  return previewPositions(getDb(), await getRequestActor(), input);
}

export async function finish() {
  const result = await finishSetup(getDb(), await getRequestActor(), {});
  // Another refusal means the page is out of date, so it's refreshed too.
  // Signed out, a refresh would leave the page.
  if (!isSignedOut(result)) refresh();
  return result;
}
