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
  "terms",
];

// Of these, only some columns count: whether a member is removed, and when a
// term is and whether it's current.
const COLUMNS = {
  members: ["removedAt"],
  terms: ["startsOn", "endsOn", "isCurrent"],
};

// These start a term, which carries over only what last term's holders had.
// That's HQ's own work, so it isn't refused for who set it off. Adding one here
// is a decision: everything else an action writes has to be checked.
const STARTS_A_TERM = ["terms.change-dates", "terms.create", "terms.update"];

// A new time zone can bring back a term that was over, and with it whoever was
// on its record. `changingTerm` compares who can change permissions before and
// after that itself, and refuses it.
const COMPARES_ITSELF = ["chapter-settings.change"];

// Accepting an invitation as an admin: a system admin decided that when they
// invited them, and the person joining can't change permissions yet, so the
// check would refuse it.
const DECIDED_BEFORE = ["members.accept-invitation"];

// Reading every action's source takes a while on a busy computer.
it("every action that writes what decides who can change permissions checks who's acting", () => {
  const writers = actionWrites(COLUMNS).filter((a) =>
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
      "terms.change-dates",
    ]),
  );
  expect(
    writers
      .filter((a) => !a.checked)
      .map((a) => a.name)
      .sort(),
  ).toEqual([...STARTS_A_TERM, ...COMPARES_ITSELF, ...DECIDED_BEFORE].sort());
  // One that turns the check off says whose work it is, in a sentence.
  for (const a of writers) {
    if (a.unchecked !== undefined) {
      expect(a.unchecked, a.name).toMatch(/^(\S+ ){5,}\S+\.$/);
    }
  }
  // Finishing a hand-over writes none of them, so the people in it can.
  expect(names).not.toContain("transitions.complete");
}, 180_000);

it("reads why an action turns the check off", () => {
  expect(actionWrites(COLUMNS, "tests/support/action-examples")).toEqual([
    {
      name: "example.with-reason",
      tables: ["terms"],
      checked: false,
      unchecked: "HQ does this by itself, as an admin set it up to.",
    },
    {
      name: "example.without-reason",
      tables: ["terms"],
      checked: false,
      unchecked: "",
    },
    { name: "example.not-set", tables: ["terms"], checked: false },
  ]);
}, 180_000);
