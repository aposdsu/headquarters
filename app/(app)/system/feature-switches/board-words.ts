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

/** One side of a change: "Off", "Some people (7 people)". */
const side = (state: SwitchState, reach?: number) =>
  state === "some" && reach !== undefined
    ? `${WORD.some} (${people(reach)})`
    : WORD[state];

/** Whether only the people changed, and as many are chosen as before. */
const sameCount = (
  saved: SwitchState,
  draft: SwitchState,
  savedReach?: number,
  draftReach?: number,
): draftReach is number =>
  saved === "some" &&
  draft === "some" &&
  savedReach !== undefined &&
  savedReach === draftReach;

/**
 * What a change does: "Off to Everyone", "Some people (7 people) to Some
 * people (6 people)", or "Some people (7 people) to a different 7 people".
 */
export function fromTo(
  saved: SavedSwitch,
  draft: Draft,
  savedReach?: number,
  draftReach?: number,
): string {
  const before = side(saved.state, savedReach);
  return sameCount(saved.state, draft.state, savedReach, draftReach)
    ? `${before} to a different ${people(draftReach)}`
    : `${before} to ${side(draft.state, draftReach)}`;
}

/**
 * What a changed row reads out, since its bar can't be heard: "Blog,
 * Everyone, not saved, was Off", or when only the people changed, "Blog,
 * Some people (6 people), not saved, was 7 people".
 */
export function unsavedWords(
  saved: SavedSwitch,
  draft: Draft,
  savedReach?: number,
  draftReach?: number,
): string {
  if (
    saved.state === "some" &&
    draft.state === "some" &&
    savedReach !== undefined &&
    draftReach !== undefined
  ) {
    const was = sameCount(saved.state, draft.state, savedReach, draftReach)
      ? `a different ${people(savedReach)}`
      : people(savedReach);
    return `${saved.label}, ${side("some", draftReach)}, not saved, was ${was}`;
  }
  return `${saved.label}, ${WORD[draft.state]}, not saved, was ${WORD[saved.state]}`;
}

/** What the live region says once the drafts have changed. */
export function stillToSave(n: number): string {
  return n === 0 ? "Nothing to save." : `${changesCount(n)} not saved.`;
}

/** "3 features", "1 feature": what the bulk bar changed. */
export const features = (n: number) =>
  n === 1 ? "1 feature" : `${n} features`;

/** "7 people", "1 person". */
export const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);
