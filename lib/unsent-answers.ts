"use client";

import { useSyncExternalStore } from "react";
import { draftKey } from "./drafts";
import { hasSignedOut } from "./leave";
import {
  isFileAnswer,
  type Answer,
  type Answers,
  type FormQuestion,
} from "@/server/task-form-model";

// The answers a member has typed into a task's form and not sent, kept on this
// device: the form fills them in again, and the task's page shows them when
// they can no longer be sent.

export type Unsent = {
  values: Answers;
  /** The section the member had reached, on a form with sections. */
  at?: string;
  /** When the answers it started from were sent, or null for the first time. */
  sentAt: number | null;
  savedAt: number;
  /** "Send answers" was refused, and the task's page hasn't said so yet. */
  refused?: boolean;
};

/** Tells the page on screen that what's kept has changed. */
const CHANGED = "unsent-answers";

export const unsentKey = (memberId: string, taskId: string) =>
  draftKey("task-form-draft", memberId, taskId);

/** What was kept, for the answers sent at `sentAt` or, left out, for any. */
function parse(raw: string | null, sentAt?: number | null): Unsent | null {
  try {
    const d = JSON.parse(raw ?? "null");
    // Answers sent since, from another device say, replace what's kept.
    return d &&
      typeof d.values === "object" &&
      d.values &&
      typeof d.savedAt === "number" &&
      (sentAt === undefined || d.sentAt === sentAt)
      ? d
      : null;
  } catch {
    return null;
  }
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export const readUnsent = (key: string, sentAt: number | null) =>
  parse(stored(key), sentAt);

/** Keeps the answers, as of now unless they were kept before. */
export function writeUnsent(
  key: string,
  unsent: (Omit<Unsent, "savedAt"> & { savedAt?: number }) | null,
) {
  // Signing out removed it, and it must not come back as the page closes.
  if (hasSignedOut()) return;
  try {
    if (unsent) {
      localStorage.setItem(
        key,
        JSON.stringify({ savedAt: Date.now(), ...unsent }),
      );
    } else localStorage.removeItem(key);
  } catch {
    // Storage is full or blocked: the answers still live in the page.
  }
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(change: () => void) {
  window.addEventListener(CHANGED, change);
  window.addEventListener("storage", change);
  return () => {
    window.removeEventListener(CHANGED, change);
    window.removeEventListener("storage", change);
  };
}

/** What's kept, up to date; null on the server and while there is nothing. */
export function useUnsent(key: string, sentAt: number | null): Unsent | null {
  const raw = useSyncExternalStore(
    subscribe,
    () => stored(key),
    () => null,
  );
  const own = parse(raw, sentAt);
  if (own || !raw) return own;
  // Refused after answers were sent from another device: these are still words
  // the member tried to send and couldn't.
  const other = parse(raw);
  return other?.refused ? other : null;
}

const plain = (answer: Answer | undefined) =>
  isFileAnswer(answer) ? answer.fileId : JSON.stringify(answer ?? "");

/**
 * What was kept, without the files HQ has deleted since they were uploaded,
 * such as when the answers sent before them were approved: each question goes
 * back to what was sent. `gone` is the deleted ones and not the ones HQ still
 * has: Back can bring up the page as it was before an upload, with a list that
 * misses the newest files, and missing a deleted one loses nothing.
 */
export const withoutGone = (
  unsent: Unsent,
  sent: Answers,
  gone: readonly string[],
): Unsent => ({
  ...unsent,
  values: Object.fromEntries(
    Object.entries(unsent.values).map(([id, answer]) => [
      id,
      isFileAnswer(answer) &&
      plain(answer) !== plain(sent[id]) &&
      gone.includes(answer.fileId)
        ? (sent[id] ?? "")
        : answer,
    ]),
  ),
});

/** Whether these answers say anything the ones already sent don't. */
export function differs(
  questions: FormQuestion[],
  values: Answers,
  sent: Answers,
): boolean {
  return questions.some((q) => {
    const now = values[q.id];
    // No box ticked is the same as no answer.
    const none = Array.isArray(now) && now.length === 0;
    return plain(none ? undefined : now) !== plain(sent[q.id]);
  });
}
