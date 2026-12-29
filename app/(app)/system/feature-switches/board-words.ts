import type { SwitchState } from "@/server/features/store";
import type { Draft } from "./drafts";

// What the Feature switches pages work out from what's saved and what's been
// changed since, and the words for it.

export const WORD: Record<SwitchState, string> = {
  off: "Off",
  some: "Some people",
  everyone: "Everyone",
};

/** A switch as it's saved, as far as a change to it goes. */
export type SavedSwitch = {
  name: string;
  label: string;
  state: SwitchState;
  /** Who it's on for, as "kind:id", or who it starts with for Some people. */
  chosen: string[];
};

/** Whether two lists choose the same people, in any order. */
export const sameChoice = (a: string[], b: string[]) =>
  [...a].sort().join() === [...b].sort().join();

/** Whether the draft would change who sees the feature. */
export const differs = (saved: SavedSwitch, draft: Draft) =>
  draft.state !== saved.state ||
  (draft.state === "some" && !sameChoice(draft.chosen, saved.chosen));

/** The drafts with this one set, or dropped once it's back to what's saved. */
export function withDraft(
  drafts: Record<string, Draft>,
  saved: SavedSwitch,
  draft: Draft,
): Record<string, Draft> {
  const rest = Object.fromEntries(
    Object.entries(drafts).filter(([name]) => name !== saved.name),
  );
  return differs(saved, draft) ? { ...rest, [saved.name]: draft } : rest;
}

/** "2 changes", "1 change". */
export const changesCount = (n: number) =>
  n === 1 ? "1 change" : `${n} changes`;

/** The green button that saves them. */
export const saveLabel = (n: number) =>
  n === 1 ? "Save change" : `Save ${n} changes`;

/** "Off to Everyone": what a change does. */
export function fromTo(saved: SavedSwitch, draft: Draft): string {
  if (saved.state === draft.state) {
    // Placeholder copy, not yet worded by the designer.
    return "Some people, chosen again";
  }
  return `${WORD[saved.state]} to ${WORD[draft.state]}`;
}

/** What a changed row reads out, since its bar can't be heard: "Blog, Everyone, not saved, was Off". */
export const unsavedWords = (saved: SavedSwitch, draft: Draft) =>
  `${saved.label}, ${WORD[draft.state]}, not saved, was ${WORD[saved.state]}`;

/** What the live region says once the drafts have changed. */
export function stillToSave(n: number): string {
  return n === 0 ? "Nothing to save." : `${changesCount(n)} not saved.`;
}

/** "3 features", "1 feature": what the bulk bar changed. */
export const features = (n: number) =>
  n === 1 ? "1 feature" : `${n} features`;

/** "7 people", "1 person". */
export const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);
