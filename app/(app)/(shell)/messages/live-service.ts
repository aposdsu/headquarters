import { z } from "zod";
import { connectLive } from "@/lib/messages/client";
import { keepTyped, readTyped } from "@/lib/messages/drafts";
import type { ActionResult } from "@/server/actions/define";
import { within15s } from "@/lib/utils";
import { startChatWith } from "./actions";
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
  };
}
