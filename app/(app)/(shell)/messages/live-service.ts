import { z } from "zod";
import { connectLive } from "@/lib/messages/client";
import { keepTyped, readTyped } from "@/lib/messages/drafts";
import type { ActionResult } from "@/server/actions/define";
import { within15s } from "@/lib/utils";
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
import { readReported, sendReport } from "./report-actions";
import type { Changed, MessagesService } from "./service";

// Messages for real: HQ's actions and routes, and the live connection.

const person = z.object({
  id: z.string(),
  name: z.string(),
  initials: z.string(),
  photoUrl: z.string().nullable(),
  detail: z.string().nullable(),
});
const everyone = z.object({ people: z.array(person) });

/**
 * What an action answers, or null when it fails or takes over 15 seconds, so
 * nothing on the page waits for good. Every call to HQ goes through this or has
 * a limit of its own.
 */
export const answered = <T>(
  action: Promise<ActionResult<T>>,
): Promise<ActionResult<T> | null> => within15s(action).catch(() => null);

/** Why an action said no, in its own words, or null for one with none to show. */
export function wordsOf(result: ActionResult<unknown> | null): string | null {
  if (!result || result.ok || result.error !== "invalid-input") return null;
  return Object.values(result.fieldErrors)[0]?.[0] ?? null;
}

/** How a change went. */
async function changed(
  action: Promise<ActionResult<unknown>>,
): Promise<Changed> {
  const result = await answered(action);
  return result?.ok ? { ok: true } : { ok: false, words: wordsOf(result) };
}

/** This tab's storage, or null where it's turned off. */
function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Messages for the member this page was made for. */
export function liveService(me: string): MessagesService {
  /** The last chat asked for whose answer never came: it may have been started. */
  let unanswered: { id: string; people: string } | null = null;
  return {
    me,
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
    report: async (report) => (await answered(sendReport(report)))?.ok ?? false,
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
