import type { Audience } from "@/lib/audience";
import { everyCurrentType } from "@/lib/included-types";
import { NOBODY_CAN, tooManySays } from "@/lib/messages/chapter-chats";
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

/** What a chat for every current member is for, wherever it's said. */
export const ALL_CURRENT = "All current members";

export type Who = {
  memberIds: ReadonlySet<string>;
  /** Of those in it now, how many leave. */
  leaving: number;
  /** How many more join once they can use Messages. */
  later: number;
  /** Every current member, and nobody else. */
  isMain: boolean;
};

/** Whom these choices put in a chat, and whom of `inIt` they leave out. */
export function whoIsIn(
  choices: AudienceChoices,
  chosen: readonly string[],
  inIt: readonly string[] = [],
): Who {
  const could = [...new Set([...choices.people.map((p) => p.id), ...inIt])];
  // Someone with no account type is a current member too.
  const isMain = everyCurrentType(choices.types, chosen, choices.former);
  const reached = new Set(
    isMain
      ? choices.everyone
      : choices.offered
          .filter((one) => chosen.includes(one.id))
          .flatMap((one) => one.memberIds),
  );
  const memberIds = new Set(could.filter((id) => reached.has(id)));
  return {
    memberIds,
    leaving: inIt.filter((id) => !memberIds.has(id)).length,
    later: reached.size - memberIds.size,
    isMain,
  };
}

/** Why these can't be saved, or null. */
export function problemWithWho(
  chosen: readonly string[],
  { memberIds, later }: Who,
): string | null {
  if (chosen.length === 0) return "Choose at least one.";
  return tooManySays(memberIds.size + later, later);
}

/** "109 people. 41 people leave this chat." */
export function countSays(
  chosen: readonly string[],
  { memberIds, leaving, later }: Who,
): string {
  if (chosen.length === 0) return "Nobody yet";
  const all = people(memberIds.size);
  const says =
    later === 0
      ? all
      : memberIds.size === 0
        ? NOBODY_CAN
        : `${all} now, and ${later} more once they can use Messages.`;
  if (leaving === 0) return says;
  const first = says.endsWith(".") ? says : `${says}.`;
  return `${first} ${people(leaving)} ${leaving === 1 ? "leaves" : "leave"} this chat.`;
}
