"use server";

import { startChat } from "@/server/actions/messages";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// Messages' Server Actions: each calls its action for whoever is signed in,
// which holds every rule.

export async function startChatWith(input: unknown) {
  return startChat(getDb(), await getRequestActor(), input);
}
