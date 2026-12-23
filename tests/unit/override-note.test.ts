import { expect, it } from "vitest";
import { overrideNote } from "@/app/(app)/(shell)/groups/[id]/positions/[positionId]/override-note.ts";

// What adding an override would change, said before it's added. Admins keep
// every permission, so nobody is told they'll lose one.

const NEXT =
  " This stays for whoever holds Treasurer next, until someone removes it.";
const say = (over: Partial<Parameters<typeof overrideNote>[0]>) =>
  overrideNote({
    position: "Treasurer",
    holderCount: 2,
    admins: [],
    permission: "Close events",
    effect: "take-away",
    givenBy: "Executive Board",
    ...over,
  });

it.each<[string, Parameters<typeof say>[0], string]>([
  [
    "taking it away from holders who aren't admins",
    {},
    "Treasurer's 2 holders won't be able to close events, even though Executive Board's role gives it.",
  ],
  [
    "taking away what no role gives",
    { givenBy: undefined, holderCount: 1 },
    "Treasurer's 1 holder won't be able to close events.",
  ],
  [
    "when one of them is an admin",
    { admins: ["Maya Chen"] },
    "1 of Treasurer's 2 holders won't be able to close events, even though Executive Board's role gives it. Maya Chen still can, as an admin.",
  ],
  [
    "when several are",
    { holderCount: 3, admins: ["Maya Chen", "Noah Williams"] },
    "1 of Treasurer's 3 holders won't be able to close events, even though Executive Board's role gives it. Maya Chen and Noah Williams still can, as admins.",
  ],
  [
    "when more than three are",
    { holderCount: 6, admins: ["A", "B", "C", "D"], givenBy: undefined },
    "2 of Treasurer's 6 holders won't be able to close events. 4 still can, as admins.",
  ],
  [
    "when all of them are",
    { admins: ["Maya Chen", "Noah Williams"] },
    "Treasurer's 2 holders are admins, so they can still close events.",
  ],
  [
    "when the only one is",
    { holderCount: 1, admins: ["Maya Chen"] },
    "Treasurer's 1 holder is an admin, so they can still close events.",
  ],
  [
    "when nobody holds it",
    { holderCount: 0 },
    "Nobody holds Treasurer now, so nothing changes yet.",
  ],
  [
    "adding it when nobody holds it",
    { holderCount: 0, effect: "add" },
    "Nobody holds Treasurer now, so nothing changes yet.",
  ],
  [
    "adding it",
    { effect: "add", permission: "Suggest events (approved first)" },
    "Treasurer's 2 holders will be able to suggest events.",
  ],
])("says what changes %s", (_when, over, line) => {
  expect(say(over)).toBe(line + NEXT);
});
