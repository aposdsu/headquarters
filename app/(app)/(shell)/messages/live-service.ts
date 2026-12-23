import { z } from "zod";
import { connectLive } from "@/lib/messages/client";
import { keepTyped, readTyped } from "@/lib/messages/drafts";
import {
  addToGroup,
  blockMember,
  leaveTheGroup,
  removeFromGroup,
  saveGroupDetails,
  setGroupAdmin,
  startChatWith,
  unblockMember,
  whoRunsItNext,
} from "./actions";
import { answered, changed, wordsOf } from "./answers";
import { chapterChats } from "./chapter/hq";
import type { MessagesService } from "./service";

// Messages for real: HQ's actions and routes, and the live connection.

const person = z.object({
  id: z.string(),
  name: z.string(),
  initials: z.string(),
  photoUrl: z.string().nullable(),
  detail: z.string().nullable(),
});
const everyone = z.object({ people: z.array(person) });

/** This tab's storage, or null where it's turned off. */
function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Messages for the member this page was made for. */
export function liveService(
  me: string,
  /** Whether they hold "Manage chapter chats". */
  managesChats = false,
): MessagesService {
  return {
    me,
    chapter: chapterChats(managesChats),
    connect: (told) =>
      connectLive({ me, onSignedOut: told?.signedOut, onGone: told?.gone }),
    typed: {
      read() {
        const store = storage();
        return store ? readTyped(store, me) : { drafts: {}, unsent: [] };
      },
      keep(typed) {
        const store = storage();
        if (store) keepTyped(store, me, typed);
      },
    },
    async people() {
      // The browser keeps the answer for an hour.
      const answer = await fetch("/api/messages/people", {
        signal: AbortSignal.timeout(15_000),
      });
      if (!answer.ok) throw new Error("HQ didn't list the members.");
      return everyone.parse(await answer.json()).people;
    },
    async startChat(memberIds, name) {
      const id = crypto.randomUUID();
      const result = await answered(startChatWith({ id, memberIds, name }));
      return result?.ok
        ? {
            ok: true,
            chatId: result.data.id,
            existing: result.data.existing,
          }
        : { ok: false, words: wordsOf(result) };
    },

    block: (memberId) => changed(blockMember({ memberId })),
    unblock: (memberId) => changed(unblockMember({ memberId })),

    async addPeople(chatId, memberIds) {
      const result = await answered(addToGroup({ chatId, memberIds }));
      if (result?.ok) return { ok: true };
      // The group that has exactly these people already, to open instead.
      const existing =
        result?.error === "invalid-input"
          ? result.fieldErrors["chat-id"]?.[0]
          : undefined;
      return existing
        ? { ok: false, words: null, existing }
        : { ok: false, words: wordsOf(result) };
    },
    removePerson: (chatId, memberId) =>
      changed(removeFromGroup({ chatId, memberId })),
    async nextAdmin(chatId) {
      const result = await answered(whoRunsItNext({ chatId }));
      if (!result?.ok) throw new Error("HQ didn't say who runs it next.");
      return result.data;
    },
    leaveGroup: (chatId) => changed(leaveTheGroup({ chatId })),
    setAdmin: (chatId, memberId, isAdmin) =>
      changed(setGroupAdmin({ chatId, memberId, isAdmin })),
    saveDetails: (chatId, details) =>
      changed(saveGroupDetails({ chatId, ...details })),
  };
}
