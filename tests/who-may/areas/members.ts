import type { Area } from "../line.ts";
import type { World } from "../world.ts";

// Members, their status and what's kept about them.

const id = "50000000-0000-4000-8000-000000000001";
const about = (person: "plain" | "other" | "admin") => (w: World) => ({
  memberId: w.people[person],
});
const themself =
  (
    permission:
      "remove-members" | "delete-an-account" | "force-a-password-reset",
  ) =>
  (w: World) => ({ memberId: w.only[permission] });

const note = (w: World) =>
  w.db.insert(w.tables.memberNotes).values({
    id,
    memberId: w.people.plain,
    authorId: w.only["manage-the-roster"],
    notedOn: "2027-03-01",
    body: "A note",
  });

export default {
  "members.changeMemberEmail": {
    who: "Force a password reset for someone else who signs in and can't change permissions; Edit member details for someone with no account",
    input: (w) => ({ memberId: w.people.plain, email: "new@example.test" }),
    allowed: [
      "only:force-a-password-reset",
      "admin",
      {
        as: "only:edit-member-details",
        given: (w) =>
          w.db
            .update(w.tables.members)
            .set({ accountId: null })
            .where(w.is(w.tables.members.id, w.people.plain)),
      },
    ],
    refused: [
      "plain",
      "only:edit-member-details",
      "all-but:force-a-password-reset",
      {
        as: "only:force-a-password-reset",
        input: (w) => ({ ...about("admin")(w), email: "new@example.test" }),
      },
      {
        as: "only:force-a-password-reset",
        input: (w) => ({
          ...themself("force-a-password-reset")(w),
          email: "new@example.test",
        }),
      },
    ],
  },
  "members.describeRemoval": {
    who: "Remove members, and Delete an account",
    input: about("other"),
    allowed: ["only:remove-members", "only:delete-an-account", "admin"],
    refused: ["plain", "only:manage-the-roster"],
  },
  "members.removeMember": {
    who: "but not themself",
    input: about("other"),
    allowed: ["only:remove-members"],
    refused: [
      "plain",
      { as: "only:remove-members", input: themself("remove-members") },
    ],
  },
  "members.restoreMember": {
    who: "unless the account was deleted",
    given: (w) =>
      w.db
        .update(w.tables.members)
        .set({ removedAt: w.hours(-1) })
        .where(w.is(w.tables.members.id, w.people.other)),
    input: about("other"),
    allowed: ["only:remove-members"],
    refused: [
      "plain",
      {
        as: "only:remove-members",
        given: (w) =>
          w.db
            .update(w.tables.members)
            .set({ deletedAt: w.hours(-1) })
            .where(w.is(w.tables.members.id, w.people.other)),
      },
    ],
  },
  "members.deleteAccount": {
    who: "but not themself",
    input: about("other"),
    allowed: ["only:delete-an-account"],
    refused: [
      "plain",
      { as: "only:delete-an-account", input: themself("delete-an-account") },
    ],
  },
  "two-step.resetTwoStep": {
    who: "but not for themself or someone who can change permissions",
    input: about("other"),
    allowed: ["only:force-a-password-reset"],
    refused: [
      "plain",
      { as: "only:force-a-password-reset", input: about("admin") },
      {
        as: "only:force-a-password-reset",
        input: themself("force-a-password-reset"),
      },
    ],
  },
  "member-download.downloadMembers": {
    who: "with a permission for the Membership table too: Invite and import members, Manage the roster, Remove members, Delete an account or Change a member's status",
    allowed: ["all-but:manage-the-ledger", "admin"],
    refused: ["plain", "only:download-csvs"],
  },
  "member-filters.saveMemberFilter": {
    who: "Manage the roster, their own filters",
    input: () => ({ name: "Mine", filter: {} }),
    allowed: ["only:manage-the-roster", "admin"],
    refused: [
      "plain",
      "all-but:manage-the-roster",
      {
        as: "only:manage-the-roster",
        given: (w) =>
          w.db.insert(w.tables.savedFilters).values({
            id,
            memberId: w.people.admin,
            name: "Theirs",
            filter: {},
          }),
        input: () => ({ id, name: "Mine", filter: {} }),
      },
    ],
  },
  "member-filters.deleteMemberFilter": {
    who: "Manage the roster, their own filters",
    given: (w) =>
      w.db.insert(w.tables.savedFilters).values({
        id,
        memberId: w.only["manage-the-roster"],
        name: "Mine",
        filter: {},
      }),
    input: () => ({ filterId: id }),
    allowed: ["only:manage-the-roster"],
    refused: ["plain", "admin"],
  },
  "family-tree.setBigs": {
    who: "with Manage families too when it moves a line to another family",
    input: (w) => ({ memberId: w.people.plain, bigs: [], familyId: id }),
    given: (w) =>
      w.db.insert(w.tables.families).values({ id, name: "A family" }),
    allowed: ["admin", "all-but:manage-the-ledger"],
    refused: ["plain", "only:edit-the-family-tree"],
  },
  "timeline.memberTimeline": {
    who: "Everyone signed in, and its notes only Manage the roster",
    given: note,
    input: about("plain"),
    allowed: ["only:manage-the-roster", "admin"],
    // They see the rest of the timeline.
    refused: ["plain", "other", "all-but:manage-the-roster"],
    saysYes: (answer) => JSON.stringify(answer).includes("A note"),
  },
  "timeline.deleteTimelineNote": {
    who: "their own notes",
    given: note,
    input: () => ({ noteId: id }),
    allowed: ["only:manage-the-roster"],
    refused: ["plain", "admin"],
  },
  "GET /api/search": {
    who: "everyone",
    input: () => ({ query: { q: "beach" } }),
    allowed: ["plain"],
  },
  "GET /api/invitations-from": { who: "everyone", allowed: ["plain"] },
} satisfies Area;
