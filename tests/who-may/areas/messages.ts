import { callPath } from "../../../lib/messages/contract.ts";
import { signCall } from "../../../lib/messages/sign.ts";
import { now } from "../../../server/clock.ts";
import type { Area, Line } from "../line.ts";
import type { World } from "../world.ts";

// Messages: a chat is only for the people in it, and to anyone else it doesn't
// exist, an admin included. A report is the executive board's and admins'.

const group = "40000000-0000-4000-8000-000000000001";
const otherGroup = "40000000-0000-4000-8000-000000000002";
const chapter = "40000000-0000-4000-8000-000000000003";
const otherChapter = "40000000-0000-4000-8000-000000000004";
const eventChat = "40000000-0000-4000-8000-000000000006";
const report = "40000000-0000-4000-8000-000000000005";
const message = "1772474400000-00000";

// Made up, and as long as the real ones have to be.
const ours = "made-up-secret-".repeat(5);
const another = "another-secret-".repeat(5);

/** A call signed with this secret as the messages service signs its own. */
async function signedCall(
  name: "push" | "removed",
  sent: object,
  secret: string,
) {
  const body = JSON.stringify(sent);
  const path = callPath(name);
  const headers = await signCall(
    { current: secret, next: undefined },
    { method: "POST", path, body },
    now().getTime(),
  );
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers,
    body,
  });
}

/**
 * One that only the messages service may call. These tests have no service, so
 * its settings are there for each call. What's sent is refused for what's in
 * it, once its signature is right.
 */
const byService = (
  name: "push" | "removed",
  sent: object,
  route: (request: Request) => Promise<Response>,
): Line => ({
  who: "the messages service, by its signature; no sign-in",
  saysYes: (answer) => (answer as Response).status === 400,
  input: () => signedCall(name, sent, ours),
  call: async (_w, _asker, input) => {
    const before = { ...process.env };
    process.env.MESSAGES_URL = "http://localhost:8787";
    process.env.MESSAGES_SECRET = ours;
    try {
      return await route((await input) as Request);
    } finally {
      process.env = before;
    }
  },
  allowed: ["signed-out"],
  refused: ["signed-out", "admin", "system-admin"].map((as) => ({
    as: as as "admin",
    input: () => signedCall(name, sent, another),
  })),
});

/** The secret the messages service has with HQ in the calls below. */
const secret = "made-up secret for the restore's calls";

/** Asks about a chat HQ doesn't have, signed as the restore workflow does. */
async function restoreCall(
  name: "restorable" | "restored",
  signedWith: string,
) {
  const method = name === "restorable" ? "GET" : "POST";
  const path = callPath(name, name === "restorable" ? group : undefined);
  const body =
    name === "restorable"
      ? undefined
      : JSON.stringify({ chatId: group, restoredTo: null, run: report });
  const headers = await signCall(
    { current: signedWith },
    { method, path, body: body ?? "" },
    now().getTime(),
    "restore",
  );
  return new Request(`http://localhost:3000${path}`, { method, headers, body });
}

/** One that only the workflow that restores a chat may call. */
const byRestore = (
  name: "restorable" | "restored",
  route: (request: Request) => Promise<Response>,
): Line => ({
  who: "the workflow that restores a chat, by its signature; no sign-in",
  input: () => restoreCall(name, secret),
  call: async (_w, _asker, input) => {
    const before = { ...process.env };
    process.env.MESSAGES_URL = "http://localhost:8787";
    process.env.MESSAGES_SECRET = secret;
    try {
      return await route((await input) as Request);
    } finally {
      process.env = before;
    }
  },
  allowed: ["signed-out"],
  refused: ["signed-out", "admin", "system-admin"].map((as) => ({
    as: as as "admin",
    input: () => restoreCall(name, "another made-up secret, for nobody"),
  })),
});

const permissions = {
  write: "everyone",
  react: "everyone",
  add: "admins",
  pin: "admins",
  remove: "admins",
  edit: "admins",
} as never;

/** The chair runs the first of each chat, and the goer is in it. The second is others'. */
const chats = async (w: World) => {
  const { people: p } = w;
  await w.db.insert(w.tables.chats).values([
    { id: group, kind: "group", peopleKey: "a", startedByMemberId: p.chair },
    { id: otherGroup, kind: "group", peopleKey: "b" },
    { id: chapter, kind: "chapter", name: "First chat", permissions },
    { id: otherChapter, kind: "chapter", name: "Second chat", permissions },
  ]);
  const seesFrom = w.hours(-2);
  await w.db.insert(w.tables.chatMembers).values(
    [
      ...[group, chapter].flatMap((chatId) => [
        { chatId, memberId: p.chair, isAdmin: true },
        { chatId, memberId: p.goer, isAdmin: false },
        { chatId, memberId: p.inGroup, isAdmin: false },
      ]),
      ...[otherGroup, otherChapter].flatMap((chatId) => [
        { chatId, memberId: p.organiser, isAdmin: true },
        { chatId, memberId: p.other, isAdmin: false },
      ]),
    ].map((m) => ({ ...m, seesFrom })),
  );
  // The first chapter chat is for the first group, and those two besides.
  await w.db.insert(w.tables.chatAudiences).values({
    chatId: chapter,
    groupId: w.group,
  });
};

const runsGroup = (more: (w: World) => object): Line => ({
  who: "the group's admins",
  given: chats,
  input: (w) => ({ chatId: group, ...more(w) }),
  allowed: ["chair"],
  refused: [
    "plain",
    "admin",
    "goer",
    { as: "chair", input: (w) => ({ chatId: otherGroup, ...more(w) }) },
  ],
});
const inGroup = (more: (w: World) => object): Line => ({
  who: "whoever is in the group",
  given: chats,
  input: (w) => ({ chatId: group, ...more(w) }),
  allowed: ["chair", "goer"],
  refused: [
    "plain",
    "admin",
    { as: "goer", input: (w) => ({ chatId: otherGroup, ...more(w) }) },
  ],
});
const runsChapterChat = (more: (w: World) => object): Line => ({
  who: "the chat's admins, and Manage chapter chats",
  given: chats,
  input: (w) => ({ chatId: chapter, ...more(w) }),
  allowed: ["chair", "only:manage-chapter-chats", "admin"],
  refused: [
    "plain",
    "goer",
    "all-but:manage-chapter-chats",
    { as: "chair", input: (w) => ({ chatId: otherChapter, ...more(w) }) },
  ],
});

/** The other one reported something the goer wrote. */
const reported =
  (more: object = {}) =>
  async (w: World) => {
    await chats(w);
    await w.db.insert(w.tables.messageReports).values({
      id: report,
      kind: "message",
      chatId: group,
      messages: [
        {
          id: message,
          from: w.people.goer,
          at: TODAY,
          text: "Hello",
        } as never,
      ],
      reporterMemberId: w.people.chair,
      reportedMemberId: w.people.goer,
      reason: "spam",
      ...more,
    });
  };
const TODAY = "2027-03-02T17:00:00.000Z";
const handles = (
  more: (w: World) => object = () => ({}),
  rest: Partial<Line> = {},
): Line => ({
  who: "the executive board and admins, unless it's about them",
  given: reported(),
  input: (w) => ({ reportId: report, ...more(w) }),
  allowed: ["onBoard", "admin"],
  refused: [
    "plain",
    "chair",
    "goer",
    "only:manage-chapter-chats",
    {
      as: "onBoard",
      given: (w) =>
        w.db
          .update(w.tables.messageReports)
          .set({ reportedMemberId: w.people.onBoard })
          .where(w.is(w.tables.messageReports.id, report)),
    },
  ],
  ...rest,
});

const reports = async (
  w: World,
  asker: { memberId: string } | null,
  input: unknown,
) =>
  (await import("@/server/actions/message-reports.ts")).reportMessage(
    w.db,
    asker,
    input,
  );
const removes = async (
  w: World,
  asker: { memberId: string } | null,
  input: unknown,
) =>
  (await import("@/server/actions/message-reports.ts")).removeReportedMessage(
    w.db,
    asker,
    input,
  );
const reportsIt: Line = {
  who: "whoever is or was in the chat, about someone else's message",
  given: chats,
  input: () => ({
    id: report,
    chatId: group,
    messageId: message,
    reason: "spam",
  }),
  call: reports,
  allowed: ["chair"],
  refused: ["plain", "admin", "other"],
  stopsLater: true,
};

export default {
  "messages.start": {
    who: "everyone",
    input: (w) => ({ id: group, memberIds: [w.people.other] }),
    call: async (w, asker, input) =>
      (await import("@/server/actions/messages.ts")).startChat(
        w.db,
        asker,
        input,
      ),
  },
  "event-chats.join": {
    who: "whoever is signed up for the event, and its organiser and chairs",
    given: (w) =>
      w.db.insert(w.tables.chats).values({
        id: eventChat,
        kind: "event",
        name: "An event's chat",
        eventId: w.events.coming,
      }),
    input: (w) => ({ eventId: w.events.coming }),
    call: async (w, asker, input) =>
      (await import("@/server/actions/event-chats.ts")).joinEventChat(
        w.db,
        asker,
        input,
      ),
    allowed: ["goer", "organiser", "chair"],
    refused: ["plain", "admin"],
  },
  "message-blocks.block": { who: "everyone" },
  "message-blocks.unblock": { who: "everyone" },
  "message-groups.addPeople": inGroup((w) => ({
    memberIds: [w.people.editor],
    from: "all",
    seesEarlier: false,
  })),
  "message-groups.removePerson": runsGroup((w) => ({
    memberId: w.people.inGroup,
  })),
  "message-groups.setAdmin": runsGroup((w) => ({
    memberId: w.people.goer,
    isAdmin: true,
  })),
  "message-groups.leave": inGroup(() => ({})),
  "message-groups.nextGroupAdmin": inGroup(() => ({})),
  "message-groups.saveDetails": inGroup(() => ({ name: "A name" })),

  "chapter-chats.setChapterChatPeople": runsChapterChat((w) => ({
    accountTypeIds: [],
    groupIds: [w.otherGroup],
    positionIds: [],
  })),
  "chapter-chats.setChapterChatPermission": runsChapterChat(() => ({
    permission: "write",
    allows: "admins",
    accountTypeIds: [],
    groupIds: [],
    positionIds: [],
  })),
  "chapter-chats.setChapterChatAdmin": runsChapterChat((w) => ({
    memberId: w.people.goer,
    isAdmin: true,
  })),
  "chapter-chats.setChapterChatEarlier": runsChapterChat(() => ({ on: true })),
  "chapter-chats.deleteChapterChat": runsChapterChat(() => ({})),
  "chapter-chats.readChatSettings": runsChapterChat(() => ({})),
  "chapter-chats.readChatChoices": runsChapterChat(() => ({})),
  "chapter-chats.undoDeleteChapterChat": {
    who: "whoever deleted the chat, for 10 minutes",
    given: async (w) => {
      await chats(w);
      await w.db
        .update(w.tables.chats)
        .set({
          readOnlyUntil: w.hours(30 * 24),
          readOnlyWhy: "deleted",
          deletedByMemberId: w.people.chair,
        })
        .where(w.is(w.tables.chats.id, chapter));
    },
    input: () => ({ chatId: chapter }),
    allowed: ["chair"],
    refused: ["plain", "goer", "admin", "only:manage-chapter-chats"],
  },
  "chapter-chats.saveChapterChatDetails": {
    who: "the people in the chat its own setting lets, its admins at first",
    given: chats,
    input: () => ({ chatId: chapter, name: "New name" }),
    allowed: ["chair"],
    refused: [
      "plain",
      "goer",
      "admin",
      {
        as: "chair",
        input: () => ({ chatId: otherChapter, name: "New name" }),
      },
    ],
  },
  "chapter-chats.readWhatChatIsFor": {
    who: "whoever is in the chat, and Manage chapter chats",
    given: chats,
    input: () => ({ chatId: chapter }),
    allowed: ["chair", "goer"],
    refused: ["plain", { as: "goer", input: () => ({ chatId: otherChapter }) }],
  },

  "message-reports.copyReported": reportsIt,
  "message-reports.saveReport": reportsIt,
  "message-reports.listReports": {
    who: "the executive board and admins",
    given: reported(),
    allowed: ["onBoard", "admin"],
    refused: ["plain", "chair", "inGroup", "only:manage-chapter-chats"],
  },
  "message-reports.reportedByMe": { who: "everyone" },
  "message-reports.openReport": handles(),
  "message-reports.reportAfter": handles(undefined, { stopsLater: true }),
  "message-reports.reportFiles": handles(
    () => ({ fileIds: ["0b8e4a52-0000-4000-8000-000000000001"] }),
    { stopsLater: true },
  ),
  "message-reports.closeReport": handles(() => ({ note: "Done" })),
  "message-reports.reopenReport": handles(undefined, {
    given: reported({ closedAt: new Date("2027-03-02T17:30:00Z") }),
  }),
  "message-reports.removeFromChat": handles(undefined, {
    call: removes,
    stopsLater: true,
  }),
  "message-reports.saveRemoval": handles(undefined, {
    call: removes,
    stopsLater: true,
  }),
  "message-reports.turnOffSending": handles(
    (w) => ({
      memberId: w.people.goer,
      days: null,
      until: null,
    }),
    { stopsLater: true },
  ),
  "message-reports.turnOnSending": {
    who: "the executive board and admins, never for themselves",
    input: (w) => ({ memberId: w.people.goer }),
    allowed: ["onBoard", "admin"],
    refused: [
      "plain",
      "chair",
      "goer",
      "only:manage-chapter-chats",
      { as: "onBoard", input: (w) => ({ memberId: w.people.onBoard }) },
      { as: "admin", input: (w) => ({ memberId: w.people.admin }) },
    ],
  },

  "GET /api/messages/events": {
    who: "everyone",
    input: () => ({ query: { upcoming: "1" } }),
    allowed: ["plain"],
  },
  "POST /api/messages/events": {
    who: "whoever is in the chat",
    given: chats,
    input: (w) => ({ body: { event: w.events.coming, chat: group } }),
    allowed: ["goer"],
    refused: [
      "plain",
      "admin",
      {
        as: "goer",
        input: (w) => ({ body: { event: w.events.coming, chat: otherGroup } }),
      },
    ],
  },
  // An address that's no Google file, so HQ asks nobody about it.
  "POST /api/messages/google-file": {
    who: "everyone",
    input: () => ({ body: { address: "https://made-up.test/" } }),
    allowed: ["plain"],
  },
  "GET /api/messages/people": { who: "everyone", allowed: ["plain"] },
  "POST /api/messages/push": byService(
    "push",
    { pushes: [] },
    async (request) => {
      const { POST } = await import("@/app/api/messages/push/route.ts");
      return POST(request);
    },
  ),
  "POST /api/messages/removed": byService("removed", {}, async (request) => {
    const { POST } = await import("@/app/api/messages/removed/route.ts");
    return POST(request);
  }),
  "GET /api/messages/restored/[id]": byRestore(
    "restorable",
    async (request) => {
      const { GET } = await import("@/app/api/messages/restored/[id]/route.ts");
      return GET(request, { params: Promise.resolve({ id: group }) });
    },
  ),
  "POST /api/messages/restored": byRestore("restored", async (request) => {
    const { POST } = await import("@/app/api/messages/restored/route.ts");
    return POST(request);
  }),
  "POST /api/messages/token": {
    who: "everyone",
    allowed: ["plain"],
    // The service isn't there in a test, and only someone let in hears so.
    saysYes: (answer) => (answer as Response).status === 503,
  },
} satisfies Area;
