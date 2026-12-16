"use server";

import { refresh } from "next/cache";
import {
  saveAboutYou,
  saveContact,
  saveDetails,
} from "@/server/actions/onboarding";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// Onboarding's Server Actions: each saves one step for whoever is signed in,
// then refreshes, so going back shows what was saved.

export async function aboutYou(input: unknown) {
  const result = await saveAboutYou(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function contact(input: unknown) {
  const result = await saveContact(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function details(input: unknown) {
  const result = await saveDetails(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}
