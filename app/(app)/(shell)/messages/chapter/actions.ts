"use server";

import {
  createChapterChat,
  deleteChapterChat,
  readChapterChats,
  readChatChoices,
  readChatSettings,
  readWhatChatIsFor,
  saveChapterChatDetails,
  setChapterChatAdmin,
  setChapterChatEarlier,
  setChapterChatPeople,
  setChapterChatPermission,
  undoDeleteChapterChat,
} from "@/server/actions/chapter-chats";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The chapter's chats' Server Actions: each calls its action for whoever is
// signed in, which holds every rule.

export async function chatChoices(input: unknown) {
  return readChatChoices(getDb(), await getRequestActor(), input);
}

export async function chatSettings(input: unknown) {
  return readChatSettings(getDb(), await getRequestActor(), input);
}

export async function everyChapterChat() {
  return readChapterChats(getDb(), await getRequestActor(), {});
}

export async function whatChatIsFor(input: unknown) {
  return readWhatChatIsFor(getDb(), await getRequestActor(), input);
}

export async function makeChat(input: unknown) {
  return createChapterChat(getDb(), await getRequestActor(), input);
}

export async function changeWhoChatIsFor(input: unknown) {
  return setChapterChatPeople(getDb(), await getRequestActor(), input);
}

export async function changeWhoCan(input: unknown) {
  return setChapterChatPermission(getDb(), await getRequestActor(), input);
}

export async function changeGroupAdmin(input: unknown) {
  return setChapterChatAdmin(getDb(), await getRequestActor(), input);
}

export async function letNewPeopleSeeEarlier(input: unknown) {
  return setChapterChatEarlier(getDb(), await getRequestActor(), input);
}

export async function deleteChat(input: unknown) {
  return deleteChapterChat(getDb(), await getRequestActor(), input);
}

export async function bringBackChat(input: unknown) {
  return undoDeleteChapterChat(getDb(), await getRequestActor(), input);
}

export async function saveChatDetails(input: unknown) {
  return saveChapterChatDetails(getDb(), await getRequestActor(), input);
}
