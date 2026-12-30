import type { Area } from "../line.ts";

// What a permission alone decides, where a rule in the schema's code wants
// something particular in the input.

const amount = { amount: "1.00" };
const email = { email: "someone@example.test" };
const chosen = { url: "https://example.test/" };

export default {
  "budgets.createBudget": {
    input: (w) => ({
      termId: w.term,
      groupId: w.group,
      name: "A budget",
      cents: 100,
    }),
  },
  "budgets.updateBudget": { add: { cents: 100 } },
  "chapter-settings.describeTimeZoneChange": {
    input: () => ({ timeZone: "America/Chicago" }),
  },
  "dues.addFee": { add: amount },
  "dues.changeDues": { add: amount },
  "dues.editFee": { add: amount },
  "dues.editPayment": { add: amount },
  "dues.recordPayment": { add: amount },
  "ledger.addEntry": { add: amount },
  "ledger.editEntry": { add: amount },
  "group-email.sendGroupEmail": {
    input: (w) => ({
      id: w.events.coming,
      audience: { accountTypeIds: [], groupIds: [w.group], positionIds: [] },
      subject: "Hello",
      body: "<p>Hello</p>",
    }),
  },
  "groups.addPositionOverride": { add: { permission: "view-reports" } },
  "groups.setPositionAccount": {
    who: "admins only",
    input: (w) => ({ positionId: w.position, ...email }),
    allowed: ["admin"],
    refused: ["only:manage-groups-and-positions"],
    stopsLater: true,
  },
  "groups.removePositionAccount": {
    who: "admins only",
    input: (w) => ({ positionId: w.position }),
    allowed: ["admin"],
    refused: ["only:manage-groups-and-positions"],
    stopsLater: true,
  },
  "invitations.changeInvitationEmail": { add: email },
  "invitations.inviteMember": { add: email },
  "menu.addMenuLink": { add: chosen },
  "menu.editMenuLink": { add: chosen },
  "menu.moveMenuPage": { add: { href: "/members" } },
  "menu.setMenuPageShown": { add: { href: "/members" } },
  "roles.createRole": { add: { permissions: ["view-reports"] } },
  "roles.updateRole": { add: { permissions: ["view-reports"] } },
  "roles.grantRole": {
    input: (w) => ({
      roleId: w.group,
      termId: w.term,
      memberId: w.people.plain,
    }),
  },
  "shared-files.finishSharedFileUpload": {
    add: { driveFileId: "made-up-file-id" },
  },
  "shared-files.moveSharedItem": {
    input: (w) => ({ fileId: w.group, toFolderId: null }),
  },
  "shared-files.starSharedItemForEveryone": {
    input: (w) => ({ fileId: w.group, on: true }),
  },
  "store.createStoreItem": {
    add: { sizes: [{ size: "One size", price: "1.00" }] },
  },
  "store.updateStoreItem": {
    add: { sizes: [{ size: "One size", price: "1.00" }] },
  },
  "tasks.countAudience": {
    input: (w) => ({ termId: w.term, audience: { groupIds: [w.group] } }),
  },
  "tasks.createTask": {
    input: (w) => ({
      title: "A task",
      termId: w.term,
      dueOn: "2027-03-20",
      audience: { groupIds: [w.group] },
    }),
  },
  "tasks.describeAudienceChange": {
    input: (w) => ({
      id: w.group,
      termId: w.term,
      audience: { groupIds: [w.group] },
    }),
  },
  "chapter-chats.create": {
    input: (w) => ({
      id: w.events.coming,
      name: "A chat",
      groupIds: [w.group],
      accountTypeIds: [],
      positionIds: [],
      audience: { groupIds: [w.group], accountTypeIds: [], positionIds: [] },
    }),
    call: async (w, asker, input) =>
      (await import("@/server/actions/chapter-chats.ts")).createChapterChat(
        w.db,
        asker,
        input,
      ),
  },
  "reports.copyOwesContacts": {
    input: (w) => ({ termId: w.term, list: "who-owes", field: "email" }),
    call: async (w, asker, input) =>
      (await import("@/server/actions/reports.ts")).copyMemberContacts(
        w.db,
        asker,
        input,
      ),
  },
  "reports.copyProgressContacts": {
    input: (w) => ({ termId: w.term, list: "member-progress", field: "email" }),
    call: async (w, asker, input) =>
      (await import("@/server/actions/reports.ts")).copyMemberContacts(
        w.db,
        asker,
        input,
      ),
  },
} satisfies Area;
