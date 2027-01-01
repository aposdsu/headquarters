import type { Area, Line } from "../line.ts";
import type { World } from "../world.ts";

// The chapter's own settings, hand-overs, announcements, files and Google.

const id = "90000000-0000-4000-8000-000000000001";
const task = "90000000-0000-4000-8000-000000000002";
const next = "90000000-0000-4000-8000-000000000003";
const coverGrant = "90000000-0000-4000-8000-000000000009";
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
  "audit-download.downloadAuditLog": {
    who: "See the audit log",
    input: () => ({}),
    allowed: ["admin", "only:see-the-audit-log"],
    refused: ["plain"],
  },
  "announcements.updateAnnouncement": managesBoards({
    audience: { kind: "executive-board" },
  }),
  "announcements.pinAnnouncement": managesBoards({ pinned: true }),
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
    input: () => ({ senderName: "Made-up chapter" }),
  },
  "/_shell/try-now-action.tryServiceNow": {
    who: "System admin",
    input: () => "client",
    allowed: ["system-admin"],
    refused: ["plain", "admin"],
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
  "/roles/actions.readGiveRoleOptions": {
    who: "Assign roles",
    allowed: ["only:assign-roles", "admin"],
    refused: ["plain", "all-but:assign-roles"],
    saysYes: (answer) => answer !== null,
  },
  "/roles/actions.readGrantCover": {
    who: "Assign roles",
    given: async (w) => {
      const [role] = await w.db.select().from(w.tables.roles).limit(1);
      await w.db.insert(w.tables.grants).values({
        id: coverGrant,
        roleId: role.id,
        termId: w.term,
        memberId: w.people.plain,
      });
    },
    input: () => coverGrant,
    allowed: ["only:assign-roles", "admin"],
    refused: ["plain", "all-but:assign-roles"],
    saysYes: (answer) => answer === 1,
  },
  // Old addresses: they only send people on, and the page there checks.
  "GET /groups/[id]": { who: "no sign-in", allowed: ["signed-out", "plain"] },
  "GET /groups/[id]/positions/[positionId]": {
    who: "no sign-in",
    allowed: ["signed-out", "plain"],
  },
  "GET /groups/assign": { who: "no sign-in", allowed: ["signed-out", "plain"] },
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

  "/system/feature-switches/actions.save": {
    who: "System admin",
    input: () => ({ changes: [{ name: "carpools", state: "off" }] }),
    allowed: ["system-admin"],
    refused: ["plain", "admin", "signed-out"],
  },
} satisfies Area;
