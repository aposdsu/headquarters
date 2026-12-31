import { z } from "zod";
import { connectLive } from "@/lib/messages/client";
import { keepTyped, readTyped } from "@/lib/messages/drafts";
import {
  addToGroup,
  askedAboutPush,
  blockMember,
  leaveTheGroup,
  removeFromGroup,
  saveGroupDetails,
  setGroupAdmin,
  startChatWith,
  unblockMember,
  whoRunsItNext,
} from "./actions";
import { within15s } from "@/lib/utils";
import { answered, changed, notSaved, wordsOf } from "./answers";
import { chapterChats } from "./chapter/hq";
import { readReported, sendReport } from "./report-actions";
import type { MessagesService } from "./service";
import type { PushSetup } from "@/server/notifications/push-setup";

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
  /** What turning push on needs, for someone who hasn't been asked yet. */
  pushSetup: PushSetup | null = null,
): MessagesService {
  /** The last chat asked for whose answer never came: it may have been started. */
  let unanswered: { id: string; people: string } | null = null;
  return {
    me,
    chapter: chapterChats(managesChats),
    push: pushSetup
      ? { setup: pushSetup, asked: () => void answered(askedAboutPush()) }
      : undefined,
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
      if (!answer.ok) throw new Error("The app didn't list the members.");
      return everyone.parse(await answer.json()).people;
    },
    async startChat(memberIds, name) {
      const people = memberIds.toSorted().join();
      const id =
        unanswered?.people === people ? unanswered.id : crypto.randomUUID();
      const result = await answered(startChatWith({ id, memberIds, name }));
      unanswered = result ? null : { id, people };
      if (!result?.ok) return { ok: false, words: wordsOf(result) };
      const { data } = result;
      // The first try did start it, so what it's called now is saved to it. Any
      // other chat with these people has an id of its own, and keeps its name.
      if (data.existing && data.id === id && data.name !== (name ?? null)) {
        await answered(
          saveGroupDetails({ chatId: data.id, name: name ?? null }),
        );
      }
      return { ok: true, chatId: data.id, existing: data.existing };
    },
    report: async (report) => (await within15s(sendReport(report))).ok,
    async reported() {
      const result = await answered(readReported());
      return result?.ok ? result.data : [];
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
      return existing ? { ok: false, words: null, existing } : notSaved(result);
    },
    removePerson: (chatId, memberId) =>
      changed(removeFromGroup({ chatId, memberId })),
    async nextAdmin(chatId) {
      const result = await answered(whoRunsItNext({ chatId }));
      if (!result?.ok) throw new Error("The app didn't say who runs it next.");
      return result.data;
    },
    leaveGroup: (chatId) => changed(leaveTheGroup({ chatId })),
    setAdmin: (chatId, memberId, isAdmin) =>
      changed(setGroupAdmin({ chatId, memberId, isAdmin })),
    saveDetails: (chatId, details) =>
      changed(saveGroupDetails({ chatId, ...details })),
  };
}
