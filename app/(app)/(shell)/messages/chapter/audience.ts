import type { Audience } from "@/lib/audience";
import { everyCurrentType } from "@/lib/included-types";
import { LIMITS } from "@/lib/messages/shapes";
import type { AudienceChoices } from "@/server/messages/chapter-chats";
import { people } from "../words";

// Who's in a chapter chat, from the account types, groups and positions chosen
// for it. HQ works it out again as it saves.

export const audienceOf = (
  { offered }: AudienceChoices,
  chosen: readonly string[],
): Audience => {
  const ids = (kind: AudienceChoices["offered"][number]["kind"]) =>
    offered.flatMap((one) =>
      one.kind === kind && chosen.includes(one.id) ? one.id : [],
    );
  return {
    accountTypeIds: ids("account-type"),
    groupIds: ids("group"),
    positionIds: ids("position"),
  };
};

/** Whom these choices put in a chat, and whom of `inIt` they leave out. */
export function whoIsIn(
  choices: AudienceChoices,
  chosen: readonly string[],
  inIt: readonly string[] = [],
): { memberIds: ReadonlySet<string>; leaving: number; isFor: number } {
  const could = [...new Set([...choices.people.map((p) => p.id), ...inIt])];
  // Every account type of current members is all of them, someone with none included.
  const reached = new Set(
    everyCurrentType(choices.types, chosen, choices.former)
      ? choices.everyone
      : choices.offered
          .filter((one) => chosen.includes(one.id))
          .flatMap((one) => one.memberIds),
  );
  const memberIds = new Set(could.filter((id) => reached.has(id)));
  return {
    memberIds,
    // With or without an account, as HQ counts them against the limit.
    isFor: reached.size,
    leaving: inIt.filter((id) => !memberIds.has(id)).length,
  };
}

/** Why these can't be saved, or null. */
export function problemWithWho(
  chosen: readonly string[],
  count: number,
): string | null {
  if (chosen.length === 0) return "Choose at least one.";
  return count > LIMITS.people
    ? `A chat can have ${LIMITS.people} people. This is ${count}.`
    : null;
}

/** "109 people. 41 people leave this chat." */
export function countSays(
  chosen: readonly string[],
  { memberIds, leaving }: ReturnType<typeof whoIsIn>,
): string {
  if (chosen.length === 0) return "Nobody yet";
  const all = people(memberIds.size);
  if (leaving === 0) return all;
  return `${all}. ${people(leaving)} ${leaving === 1 ? "leaves" : "leave"} this chat.`;
}

/** "3 people are waiting for room" */
export const waitingSays = (waiting: number) =>
  `${people(waiting)} ${waiting === 1 ? "is" : "are"} waiting for room`;
