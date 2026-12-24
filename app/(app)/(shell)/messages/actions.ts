"use server";

import {
  addPeople,
  leave,
  nextGroupAdmin,
  removePerson,
  saveDetails,
  setAdmin,
} from "@/server/actions/message-groups";
import { block, unblock } from "@/server/actions/message-blocks";
import { startChat } from "@/server/actions/messages";
import { savePreference } from "@/server/actions/preferences";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// Messages' Server Actions: each calls its action for whoever is signed in,
// which holds every rule.

export async function startChatWith(input: unknown) {
  return startChat(getDb(), await getRequestActor(), input);
}

export async function blockMember(input: unknown) {
  return block(getDb(), await getRequestActor(), input);
}

export async function unblockMember(input: unknown) {
  return unblock(getDb(), await getRequestActor(), input);
}

export async function addToGroup(input: unknown) {
  return addPeople(getDb(), await getRequestActor(), input);
}

export async function removeFromGroup(input: unknown) {
  return removePerson(getDb(), await getRequestActor(), input);
}

export async function whoRunsItNext(input: unknown) {
  return nextGroupAdmin(getDb(), await getRequestActor(), input);
}

export async function leaveTheGroup(input: unknown) {
  return leave(getDb(), await getRequestActor(), input);
}

export async function setGroupAdmin(input: unknown) {
  return setAdmin(getDb(), await getRequestActor(), input);
}

export async function saveGroupDetails(input: unknown) {
  return saveDetails(getDb(), await getRequestActor(), input);
}

/** They sent their first message and were asked about push, which happens once. */
export async function askedAboutPush() {
  return savePreference(getDb(), await getRequestActor(), {
    name: "messages-push-asked",
    value: true,
  });
}
