import type { Area, Line } from "../line.ts";
import type { World } from "../world.ts";

// The chapter's own settings, hand-overs, announcements, files and Google.

const id = "90000000-0000-4000-8000-000000000001";
const task = "90000000-0000-4000-8000-000000000002";
const next = "90000000-0000-4000-8000-000000000003";
const keptLink = (w: World) =>
  w.db.insert(w.tables.linkPreviews).values({
    url: "https://example.test/",
    preview: { title: "A page" } as never,
  });

/** The first position passes from the one in the first group to someone else. */
const handOver = async (w: World) => {
  await w.db.insert(w.tables.terms).values({
    id: next,
    name: "Fall 2027",
    startsOn: "2027-08-01",
    endsOn: "2027-12-31",
  });
  await w.db
    .update(w.tables.positions)
    .set({ accountEmail: "position@example.test" })
    .where(w.is(w.tables.positions.id, w.position));
  await w.db.insert(w.tables.positionHolders).values({
    positionId: w.position,
    memberId: w.people.other,
    termId: next,
  });
  await w.db.insert(w.tables.tasks).values({
    id: task,
    title: "Hand over",
    termId: w.term,
    dueOn: "2027-06-30",
    how: "transition",
  });
  await w.db.insert(w.tables.positionTransitions).values({
    id,
    positionId: w.position,
    fromTermId: w.term,
    toTermId: next,
    taskId: task,
  });
};
const transition = (more: Partial<Line>): Line => ({
  given: handOver,
  input: () => ({ transitionId: id }),
  ...more,
});

const picked = {
  url: "https://example.test/",
  name: "A file",
  accessToken: "made-up-token",
};
/** The first group's position has a Google account, and its holder manages files. */
const holdsAccount = async (w: World) => {
  await w.db
    .update(w.tables.positions)
    .set({ accountEmail: "position@example.test" })
    .where(w.is(w.tables.positions.id, w.position));
  await w.db.insert(w.tables.positionHolders).values({
    positionId: w.position,
    memberId: w.only["manage-shared-files"],
    termId: w.term,
  });
};
const picks = (input: object, rest: Partial<Line> = {}): Line => ({
  who: "with Google's file picker only when they hold a position with a Google account",
  input: () => input,
  allowed: [{ as: "only:manage-shared-files", given: holdsAccount }],
  refused: ["plain", "only:manage-shared-files"],
  ...rest,
});

const starred = (w: World) =>
  w.db
    .insert(w.tables.sharedFileFolders)
    .values({ id, name: "A folder", slug: "a-folder" });

// An announcement for the executive board only: posted, or still waiting.
const boardOnly = "80000000-0000-4000-8000-000000000001";
const forBoard =
  (poster: (w: World) => string, waiting = false) =>
  (w: World) =>
    w.db.insert(w.tables.announcements).values({
      id: boardOnly,
      text: "Hello",
      postedBy: poster(w),
      audience: { kind: "executive-board" },
      ...(waiting ? { postAt: w.hours(24) } : { postedAt: w.hours(-1) }),
    } as never);
const managesBoards = (more: object, waiting = false): Line => {
  const officer = "only:post-announcements" as const;
  const theirs = forBoard((w) => w.people.onBoard, waiting);
  return {
    who: "an executive-board one only for its poster, the executive board and admins",
    add: { id: boardOnly, ...more },
    allowed: [
      { as: "admin", given: theirs },
      {
        as: officer,
        given: forBoard((w) => w.only["post-announcements"], waiting),
      },
      {
        as: officer,
        given: async (w) => {
          await theirs(w);
          await w.db.insert(w.tables.positionHolders).values({
            positionId: w.boardPosition,
            memberId: w.only["post-announcements"],
            termId: w.term,
          });
        },
      },
    ],
    refused: [{ as: officer, given: theirs }],
  };
};

export default {
  "announcements.updateAnnouncement": managesBoards({
    audience: { kind: "executive-board" },
  }),
  "announcements.deleteAnnouncement": managesBoards({}),
  "announcements.postScheduledAnnouncementNow": managesBoards({}, true),

  "transitions.markTransitionStep": transition({
    who: "whoever takes the position over",
    input: () => ({ transitionId: id, step: "password", done: true }),
    allowed: ["other"],
    refused: ["plain", "inGroup", "admin"],
  }),
  "transitions.tickOffTransition": transition({
    who: "whoever hands the position over or takes it over",
    allowed: ["inGroup"],
    refused: ["plain", "inOtherGroup", "admin"],
  }),
  "transitions.completeTransition": transition({
    who: "the executive board and admins",
    allowed: ["onBoard", "admin"],
    refused: ["plain", "inGroup", "other", "only:manage-groups-and-positions"],
  }),
  "term-start.reviewStart": {
    who: "with each choice's own permission to change it",
    input: (w) => ({ termId: w.term, seenReviewedAt: null, choices: [] }),
    // Nothing is left to choose for a term that has started.
    allowed: ["only:change-chapter-settings"],
    refused: ["plain"],
    saysYes: (answer) => (answer as { error?: string }).error === "closed",
  },
  "chapter-settings.changeChapterSettings": {
    who: "with Manage HQ's Google connection too for its accounts' addresses",
    input: () => ({ sendingEmail: "hq@example.test" }),
    allowed: ["admin", "all-but:manage-the-ledger"],
    refused: ["plain", "only:change-chapter-settings"],
  },
  "google-connection.setGoogleAddresses": {
    who: "with Manage HQ's Google connection too",
    input: () => ({ sending: "hq@example.test" }),
    allowed: ["admin", "all-but:manage-the-ledger"],
    refused: ["plain", "only:change-chapter-settings"],
  },
  "/settings/chapter/google/actions.startGoogleConnect": {
    who: "Manage HQ's Google connection",
    input: () => {
      const form = new FormData();
      form.set("account", "sending");
      return form;
    },
    allowed: ["only:manage-hqs-google-connection", "admin"],
    refused: ["plain", "all-but:manage-hqs-google-connection"],
    // Let in, it stops at the sign-in client a test doesn't have.
    saysYes: (answer) =>
      (answer as Response).headers.get("location")!.includes("result=failed"),
  },
  "GET /api/google/callback": {
    who: "Manage HQ's Google connection",
    allowed: ["only:manage-hqs-google-connection", "admin"],
    refused: ["plain", "all-but:manage-hqs-google-connection"],
    saysYes: (answer) =>
      !(answer as Response).headers.get("location")!.includes("result=refused"),
  },
  "/_shell/try-now-action.tryServiceNow": {
    who: "Manage HQ's Google connection, and the system admin",
    input: () => "client",
    allowed: ["only:manage-hqs-google-connection", "admin", "system-admin"],
    refused: ["plain", "all-but:manage-hqs-google-connection"],
    saysYes: (answer) => answer !== null,
  },

  "/announcements/actions.reachOf": {
    who: "Post announcements; an executive-board one only for its poster, the executive board and admins",
    input: () => ({ id: boardOnly, written: null }),
    allowed: [
      { as: "admin", given: forBoard((w) => w.people.onBoard, true) },
      {
        as: "only:post-announcements",
        given: forBoard((w) => w.only["post-announcements"], true),
      },
    ],
    refused: (
      [
        "plain",
        "only:post-announcements",
        "all-but:post-announcements",
      ] as const
    ).map((as) => ({ as, given: forBoard((w) => w.people.onBoard, true) })),
    saysYes: (answer) => (answer as { ok: boolean }).ok,
  },
  "/announcements/actions.linkPreview": {
    who: "everyone",
    given: keptLink,
    input: () => "https://example.test/",
    allowed: ["plain"],
    saysYes: (answer) => answer !== null,
  },
  "GET /announcements/image/[id]": {
    who: "whoever the announcement is for, and whoever posted or manages it",
    given: async (w) => {
      await w.db.insert(w.tables.storedFiles).values({
        id: task,
        key: "announcement-image/made-up",
        bucket: "hq-test-private",
        kind: "announcement-image",
        size: 1,
        contentType: "image/webp",
        uploadedBy: w.people.editor,
        confirmedAt: w.hours(-1),
        belongsToType: "announcement",
        belongsToId: id,
      });
      await w.db.insert(w.tables.announcements).values({
        id,
        text: "Hello",
        postedBy: w.people.editor,
        imageFileId: task,
        audience: {
          accountTypeIds: [],
          groupIds: [w.group],
          positionIds: [],
          memberIds: [],
        },
      } as never);
    },
    input: () => ({ params: { id } }),
    allowed: ["inGroup", "editor", "admin"],
    refused: ["plain", "inOtherGroup", "all-but:post-announcements"],
  },
  "/group-email/actions.cover": {
    who: "Email a group",
    input: (w) => ({
      accountTypeIds: [],
      groupIds: [w.group],
      positionIds: [],
    }),
    allowed: ["only:email-a-group", "admin"],
    refused: ["plain", "all-but:email-a-group"],
    saysYes: (answer) =>
      (answer as { data?: { count: number } }).data?.count === 1,
  },
  "GET /api/notifications": { who: "everyone", allowed: ["plain"] },
  "GET /api/link-preview/image": {
    who: "everyone",
    allowed: ["plain"],
    saysYes: (answer) => ![401, 500].includes((answer as Response).status),
  },

  "shared-files.starSharedItem": {
    who: "everyone",
    given: starred,
    input: () => ({ folderId: id, on: true }),
    allowed: ["plain"],
  },
  "shared-files.checkSharedLink": picks({
    url: picked.url,
    accessToken: picked.accessToken,
  }),
  "shared-files.turnOnLinkSharing": picks({
    url: picked.url,
    accessToken: picked.accessToken,
  }),
  "shared-files.addSharedFile": picks(picked, { stopsLater: true }),
  "POST /api/shared-files/check": {
    who: "Manage shared files",
    given: holdsAccount,
    input: () => ({ body: { url: picked.url, accessToken: "made-up-token" } }),
    allowed: ["only:manage-shared-files"],
    refused: ["plain", "all-but:manage-shared-files"],
  },
  "GET /api/shared-files/picture": {
    who: "everyone",
    given: (w) =>
      w.db.insert(w.tables.sharedFiles).values({
        id,
        key: "made-up",
        url: "https://example.test/",
        name: "A file",
        title: "A file",
        kind: "link",
        site: "example.test",
        addedByMemberId: w.people.editor,
      }),
    input: () => ({ query: { id, size: "small" } }),
    allowed: ["plain"],
    saysYes: (answer) => ![401, 500].includes((answer as Response).status),
  },

  "feature-switches.saveSwitch": {
    who: "an admin the system admin lets change feature switches",
    given: (w) =>
      w.db.insert(w.tables.systemGrants).values(
        // Without the admin role, it lets them do nothing.
        [w.people.admin, w.people.other].map((memberId) => ({
          memberId,
          permission: "change-feature-switches",
        })),
      ),
    input: () => ({ name: "carpools", state: "off" }),
    allowed: ["admin"],
    refused: [
      "plain",
      "other",
      "only:change-chapter-settings",
      "only:change-permissions",
    ],
  },
  "/system/feature-switches/actions.save": {
    who: "the system admin, and an admin they let change feature switches",
    input: () => ({ name: "carpools", state: "off" }),
    allowed: [
      "system-admin",
      {
        as: "admin",
        given: (w) =>
          w.db.insert(w.tables.systemGrants).values({
            memberId: w.people.admin,
            permission: "change-feature-switches",
          }),
      },
    ],
    refused: ["plain", "admin", "signed-out"],
  },
} satisfies Area;
