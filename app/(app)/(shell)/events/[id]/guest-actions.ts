"use server";

import { refresh } from "next/cache";
import { refreshGuestAnswers } from "@/server/actions/guest-answers";
import { addGuest, removeGuest, setGuestAnswer } from "@/server/actions/guests";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The event page's guest calls: the Add guests dialog and each guest's menu.
// The page shows the new list as soon as an action has saved.

export async function addGuestToEvent(input: unknown) {
  const result = await addGuest(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function removeGuestFromEvent(input: unknown) {
  const result = await removeGuest(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function answerForGuest(input: unknown) {
  const result = await setGuestAnswer(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

/** Read once the page shows; the list is drawn again only if an answer changed. */
export async function readGuestAnswersFromGoogle(input: { eventId: string }) {
  const result = await refreshGuestAnswers(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok && result.data.changed) refresh();
  return result;
}
