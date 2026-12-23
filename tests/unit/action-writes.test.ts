import { expect, it } from "vitest";
import { actionWrites } from "../support/action-writes.ts";

// Who can change permissions follows from these tables. An action that writes
// one sets `permissionGiversCheck`, so it can't change who has that permission
// for someone who doesn't have it.
const DECIDES = [
  "accountTypes",
  "admins",
  "grants",
  "groups",
  "memberAccountTypes",
  "members",
  "positionHolders",
  "positionOverrides",
  "positions",
  "rolePermissions",
  "roles",
];

// These start a term, which carries over only what last term's holders had.
// That's HQ's own work, so it isn't refused for who set it off. Adding one here
// is a decision: everything else an action writes has to be checked.
const STARTS_A_TERM = [
  "feature-switches.change",
  "terms.change-dates",
  "terms.create",
  "terms.update",
];

// Reading every action's source takes a while on a busy computer.
it("every action that writes what decides who can change permissions checks who's acting", () => {
  // Of a member's own record, only whether they're removed counts.
  const writers = actionWrites({ members: ["removedAt"] }).filter((a) =>
    a.tables.some((table) => DECIDES.includes(table)),
  );
  const names = writers.map((a) => a.name);
  // The reader finds a write in the action itself, in a function it calls and
  // in one from another file.
  expect(names).toEqual(
    expect.arrayContaining([
      "groups.assign-positions",
      "groups.delete",
      "members.remove",
      "members.update-from-list",
    ]),
  );
  expect(
    writers
      .filter((a) => !a.checked)
      .map((a) => a.name)
      .sort(),
  ).toEqual(STARTS_A_TERM);
  // Finishing a hand-over writes none of them, so the people in it can.
  expect(names).not.toContain("transitions.complete");
}, 180_000);
