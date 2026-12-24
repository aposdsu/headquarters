"use server";

import { refresh } from "next/cache";
import { joinEventChat } from "@/server/actions/event-chats";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

/** Joins an event's chat, from its page or its card in a chat. */
export async function joinChat(input: unknown) {
  const result = await joinEventChat(getDb(), await getRequestActor(), input);
  // The page's button comes back with the answer.
  if (result.ok) refresh();
  return result;
}
