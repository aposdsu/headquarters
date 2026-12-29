// Acceptance tests for HQ's side of message reports: what HQ keeps when a
// message or a group is reported, what the executive board and admins can do
// with a report, and how long it stays. These are Vitest tests with PGlite.
//
// The messages service is the stand-in: HQ's signed calls go to it in place of
// `fetch`. Messages are written through connected tabs, and what members get is
// read back the same way. Every call HQ makes is noted, and a test can answer
// one itself for what the stand-in doesn't do, such as an edited message.
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { eq, like, and, isNull, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Command,
  Connection,
  MessagesEvent,
} from "@/lib/messages/contract.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { saveSwitchAsSystemAdmin } from "@/server/actions/feature-switches.ts";
import { deleteAccount } from "@/server/actions/members.ts";
import {
  closeReport,
  openReport,
  removeReportedMessage,
  reopenReport,
  reportMessage,
  turnOffSending,
  turnOnSending,
} from "@/server/actions/message-reports.ts";
import { setNotificationChoice } from "@/server/actions/notification-settings.ts";
import { startChat } from "@/server/actions/messages.ts";
import { listAuditLog } from "@/server/audit-log.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  auditLog,
  chatMembers,
  chats,
  featureSwitchAudience,
  featureSwitches,
  groups,
  members,
  messageReports,
  messageSendingOff,
  notifications,
  outbox,
  positionHolders,
  positions,
  pushSubscriptions,
  signInMethods,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { dailyTasks, handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import {
  canRemove,
  deleteOldReports,
  listReports,
} from "@/server/message-reports.ts";
import { chatPeople } from "@/server/messages/chats.ts";
import { messagesToken } from "@/server/messages/token.ts";
import { plainText, type TextPart } from "@/server/notifications/model.ts";
import { loadChoices, shownKinds } from "@/server/notifications/preferences.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";
import { currentTestTerm } from "./current-term-helpers.ts";

// What HQ does after it has answered, such as trying a call to the service at
// once. A test can wait for all of it to finish.
const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));
const settled = async () => {
  while (background.length) await Promise.all(background.splice(0));
};

// A service that never answers is waited for.
vi.setConfig({ testTimeout: 120_000 });

const SERVICE = "https://messages.test";
const START = new Date("2027-01-15T17:00:00.000Z");
const MINUTE = 60_000;
const UNREACHABLE = "Couldn't send the report. Try again.";
const NOT_FOUND = { ok: false, error: "not-found" };

beforeEach(() => {
  // A run with every switch forced on would hide what these tests set.
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-0123456789-abcdefghijklmnop");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
});

let close: (() => Promise<void>) | undefined;
const connections: Connection[] = [];
afterEach(async () => {
  await settled();
  for (const connection of connections.splice(0)) connection.close();
  unpinClock();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearSwitchCache();
  await close?.();
  close = undefined;
});

// ---- The world ----

type Person = { id: string; name: string; actor: { memberId: string } };
type Call = { method: string; path: string; body: string; status: number };

async function world() {
  let time = START.getTime();
  pinClock(new Date(time));
  /** Moves HQ's clock on, so that what follows is clearly later. */
  const pass = (ms = MINUTE) => pinClock(new Date((time += ms)));
  const goTo = (at: Date) => pinClock(new Date((time = at.getTime())));

  const t = await createTestDb();
  close = t.close;
  const { db } = t;
  const service = createStandIn({ start: null, now: () => now().getTime() });
  const calls: Call[] = [];
  /** A test's own answer to a call, in place of the stand-in's. */
  let own: ((path: string) => Response | undefined) | undefined;
  vi.stubGlobal(
    "fetch",
    async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const call = {
        method: request.method,
        path: new URL(request.url).pathname,
        body: await request.clone().text(),
        status: 0,
      };
      calls.push(call);
      const response = own?.(call.path) ?? (await service.fetch(input, init));
      call.status = response.status;
      return response;
    },
  );
  await db
    .insert(featureSwitches)
    .values({ name: "messages", state: "everyone" });
  clearSwitchCache();

  let n = 0;
  async function person(firstName: string): Promise<Person> {
    const email = `member${++n}@example.test`;
    const name = `${firstName} Stone`;
    const accountId = randomUUID();
    await db.insert(accounts).values({ id: accountId, name, email });
    await db.insert(signInMethods).values({
      id: randomUUID(),
      accountId,
      providerId: "credential",
      userId: accountId,
      password: "never-signs-in",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const [{ id }] = await db
      .insert(members)
      .values({ firstName, lastName: "Stone", email, accountId })
      .returning({ id: members.id });
    return { id, name, actor: { memberId: id } };
  }

  async function admin(firstName = "Olive") {
    const m = await person(firstName);
    await db.insert(admins).values({ memberId: m.id });
    return m;
  }

  let term: string | undefined;
  let boardId: string | undefined;
  /** The one executive board a world can have, made when first needed. */
  async function executiveBoard() {
    boardId ??= (
      await db
        .insert(groups)
        .values({ name: "Made-up executive board", isExecutiveBoard: true })
        .returning()
    )[0]!.id;
    return boardId;
  }

  /** A member holding a position this term, on the executive board or not. */
  async function officeHolder(firstName: string, onBoard = true) {
    const m = await person(firstName);
    term ??= (await db.insert(terms).values(currentTestTerm()).returning())[0]!
      .id;
    const groupId = onBoard
      ? await executiveBoard()
      : (
          await db
            .insert(groups)
            .values({ name: `Made-up group ${++n}` })
            .returning()
        )[0]!.id;
    const [position] = await db
      .insert(positions)
      .values({ groupId, name: `Made-up position ${++n}` })
      .returning();
    await db
      .insert(positionHolders)
      .values({ positionId: position!.id, memberId: m.id, termId: term });
    return m;
  }

  /** Carries out the outbox, and expects every call to the service to have worked. */
  async function deliver() {
    await settled();
    await processOutbox(db, handlers);
    expect(
      await db
        .select()
        .from(outbox)
        .where(and(like(outbox.kind, "messages-%"), isNull(outbox.doneAt))),
    ).toEqual([]);
  }

  async function start(who: Person, others: Person[], name?: string) {
    pass();
    const result = await startChat(db, who.actor, {
      id: randomUUID(),
      memberIds: others.map((o) => o.id),
      name,
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    await deliver();
    pass();
    return result.data.id;
  }

  /** Adds or takes someone out, and tells the service. */
  async function change(
    chatId: string,
    what: Parameters<typeof chatPeople>[2],
  ) {
    pass();
    await db.transaction(async (tx) => {
      await chatPeople(tx, chatId, what);
    });
    await deliver();
    pass();
  }

  const tabs = new Map<string, Connection>();
  /** A tab of this member's with an open connection to the service. */
  async function tab(who: Person) {
    let connection = tabs.get(who.id);
    if (!connection) {
      // Asking for a token is how the service first hears of a member.
      expect(await messagesToken(db, who.actor)).not.toBeNull();
      connection = service.connect(who.id);
      tabs.set(who.id, connection);
      connections.push(connection);
    }
    await vi.waitFor(() => expect(connection.state).toEqual({ is: "open" }));
    return connection;
  }

  /** Sends one command from this member's tab and answers with the reply. */
  async function ask(who: Person, command: Command): Promise<MessagesEvent> {
    const connection = await tab(who);
    return new Promise((resolve) => {
      const stop = connection.onEvent((event) => {
        if ("requestId" in event && event.requestId === command.requestId) {
          stop();
          resolve(event);
        }
      });
      connection.send(command);
    });
  }

  const send = (who: Person, chatId: string, text: string) => {
    const messageId = randomUUID();
    return ask(who, {
      type: "send",
      requestId: randomUUID(),
      chatId,
      messageId,
      text,
    }).then((reply) => ({ reply, messageId }));
  };

  /** A message of this member's, a minute after whatever came before. */
  async function say(who: Person, chatId: string, text: string) {
    pass();
    const { reply, messageId } = await send(who, chatId, text);
    expect(reply.type, JSON.stringify(reply)).toBe("sent");
    return messageId;
  }

  /** The chat's messages as this member's screen gets them. */
  async function seenBy(who: Person, chatId: string) {
    const reply = await ask(who, {
      type: "open",
      requestId: randomUUID(),
      chatId,
    });
    if (reply.type !== "chat") throw new Error(JSON.stringify(reply));
    return reply.items.flatMap((item) =>
      item.kind === "message" ? [item] : [],
    );
  }

  async function report(
    who: Person,
    chatId: string,
    messageId: string | null,
    more: { id?: string; reason?: string; note?: string } = {},
  ) {
    pass();
    return reportMessage(db, who.actor, {
      id: randomUUID(),
      chatId,
      messageId,
      reason: "spam",
      ...more,
    });
  }

  /** A report that has to work; answers with its id. */
  async function reported(...args: Parameters<typeof report>) {
    const result = await report(...args);
    if (!result.ok) throw new Error(JSON.stringify(result));
    return (result.data as { id: string }).id;
  }

  const reports = () => db.select().from(messageReports);
  const rowOf = async (id: string) =>
    (
      await db.select().from(messageReports).where(eq(messageReports.id, id))
    )[0];
  const entries = () => db.select().from(auditLog);
  const reportEntries = async () =>
    (await entries()).filter((e) => e.action.startsWith("message-reports."));
  const sendingOff = () => db.select().from(messageSendingOff);

  async function lists(who: Person) {
    const result = await listReports(db, who.actor, {});
    if (!result.ok) throw new Error(JSON.stringify(result));
    const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
    return { open: ids(result.data.open), closed: ids(result.data.closed) };
  }

  /** Every action on one report, as this member tries it. */
  const everyAction = async (
    who: Person,
    reportId: string,
    memberId: string,
  ) => ({
    open: await openReport(db, who.actor, { reportId }),
    close: await closeReport(db, who.actor, { reportId, note: "Done" }),
    reopen: await reopenReport(db, who.actor, { reportId }),
    remove: await removeReportedMessage(db, who.actor, { reportId }),
    off: await turnOffSending(db, who.actor, { reportId, memberId }),
  });
  const ALL_NOT_FOUND = {
    open: NOT_FOUND,
    close: NOT_FOUND,
    reopen: NOT_FOUND,
    remove: NOT_FOUND,
    off: NOT_FOUND,
  };

  /** Ana and Ben's one-to-one, with one message of Ben's for Ana to report. */
  async function pair(text = "Something unkind") {
    const [ana, ben] = [await person("Ana"), await person("Ben")];
    const chatId = await start(ana, [ben]);
    const messageId = await say(ben, chatId, text);
    return { ana, ben, chatId, messageId };
  }

  return {
    db,
    service,
    calls,
    answer: (with_: typeof own) => void (own = with_),
    pass,
    goTo,
    person,
    admin,
    officeHolder,
    executiveBoard,
    deliver,
    start,
    change,
    tab,
    ask,
    send,
    say,
    seenBy,
    report,
    reported,
    reports,
    rowOf,
    entries,
    reportEntries,
    sendingOff,
    lists,
    everyAction,
    ALL_NOT_FOUND,
    pair,
  };
}

type World = Awaited<ReturnType<typeof world>>;

const texts = (row: { messages: unknown } | undefined) =>
  (row!.messages as { text: string }[]).map((m) => m.text);

const unsent = (w: World) => w.calls.filter((c) => c.path.endsWith("/report"));

// ---- The switch ----

describe("The switch is off", () => {
  it("Confirm with the messages switch off, every report action and the list answer not found and change nothing", async () => {
    const w = await world();
    const officer = await w.admin();
    const { ana, ben, chatId, messageId } = await w.pair();
    const reportId = await w.reported(ana, chatId, messageId);
    const off = await saveSwitchAsSystemAdmin(w.db, {
      name: "messages",
      state: "off",
    });
    expect(off.ok).toBe(true);
    const before = {
      reports: await w.reports(),
      entries: await w.reportEntries(),
    };

    expect(await w.report(ana, chatId, messageId)).toEqual(NOT_FOUND);
    expect(await w.everyAction(officer, reportId, ben.id)).toEqual(
      w.ALL_NOT_FOUND,
    );
    expect(
      await turnOnSending(w.db, officer.actor, { memberId: ben.id }),
    ).toEqual(NOT_FOUND);
    expect(await listReports(w.db, officer.actor, {})).toEqual(NOT_FOUND);

    expect(await w.reports()).toEqual(before.reports);
    expect(await w.reportEntries()).toEqual(before.entries);
    expect(await w.sendingOff()).toEqual([]);
  });
});

// ---- The copy ----

describe("What a report keeps", () => {
  it("Confirm a report keeps the message and the 10 before it, oldest first, with who reported whom, why and the note", async () => {
    const w = await world();
    const { ana, ben, chatId } = await w.pair("Message 1");
    const said: string[] = [];
    for (let i = 2; i <= 15; i++) {
      said.push(await w.say(i % 2 ? ben : ana, chatId, `Message ${i}`));
    }
    const thirteenth = said[11]!;
    const id = randomUUID();

    const result = await w.report(ana, chatId, thirteenth, {
      id,
      reason: "harassment",
      note: "It keeps happening",
    });

    expect(result).toMatchObject({ ok: true, data: { id, existing: false } });
    const row = await w.rowOf(id);
    expect(row).toMatchObject({
      kind: "message",
      chatId,
      reporterMemberId: ana.id,
      reportedMemberId: ben.id,
      reason: "harassment",
      note: "It keeps happening",
      messageRemovedAt: null,
      closedAt: null,
    });
    expect(row!.createdAt).toEqual(now());
    expect(texts(row)).toEqual(
      Array.from({ length: 11 }, (_, i) => `Message ${i + 3}`),
    );
    expect((row!.messages as { id: string }[]).at(-1)).toMatchObject({
      id: thirteenth,
      from: ben.id,
    });
  });

  it("Confirm reporting one of the first messages keeps only what there is", async () => {
    const w = await world();
    const { ana, ben, chatId } = await w.pair("First");
    const second = await w.say(ben, chatId, "Second");
    await w.say(ben, chatId, "Third");

    const id = await w.reported(ana, chatId, second);

    expect(texts(await w.rowOf(id))).toEqual(["First", "Second"]);
  });

  it("Confirm a report without a reason is refused and nothing is saved", async () => {
    const w = await world();
    const { ana, chatId, messageId } = await w.pair();

    const result = await reportMessage(w.db, ana.actor, {
      id: randomUUID(),
      chatId,
      messageId,
    });

    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    expect(await w.reports()).toEqual([]);
  });

  it("Confirm sending a report again, or reporting the same message again, answers with the one report there is", async () => {
    const w = await world();
    const { ana, chatId, messageId } = await w.pair();
    const id = await w.reported(ana, chatId, messageId);

    const sameId = await w.report(ana, chatId, messageId, { id });
    const newId = await w.report(ana, chatId, messageId);

    for (const again of [sameId, newId]) {
      expect(again).toMatchObject({ ok: true, data: { id, existing: true } });
    }
    expect(await w.reports()).toHaveLength(1);
  });

  it("Confirm two people who report the same message each have a report", async () => {
    const w = await world();
    const [ana, ben, cal] = [
      await w.person("Ana"),
      await w.person("Ben"),
      await w.person("Cal"),
    ];
    const chatId = await w.start(ana, [ben, cal]);
    const messageId = await w.say(ben, chatId, "Unkind");

    const first = await w.reported(ana, chatId, messageId);
    const second = await w.reported(cal, chatId, messageId);

    expect(second).not.toBe(first);
    expect(await w.reports()).toHaveLength(2);
  });

  it("Confirm your own message, one that doesn't exist, and a chat you were never in are not found", async () => {
    const w = await world();
    const { ana, ben, chatId, messageId } = await w.pair();
    const own = await w.say(ana, chatId, "Mine");
    const outsider = await w.person("Cal");

    expect(await w.report(ana, chatId, own)).toEqual(NOT_FOUND);
    expect(await w.report(ana, chatId, randomUUID())).toEqual(NOT_FOUND);
    expect(await w.report(ana, randomUUID(), messageId)).toEqual(NOT_FOUND);
    expect(await w.report(outsider, chatId, messageId)).toEqual(NOT_FOUND);
    expect(await w.report(outsider, chatId, null)).toEqual(NOT_FOUND);
    expect(await w.reports()).toEqual([]);
    // The same message can be reported by someone who can see it.
    expect((await w.report(ana, chatId, messageId)).ok).toBe(true);
    expect((await w.report(ben, chatId, own)).ok).toBe(true);
  });

  for (const how of ["left", "removed"] as const) {
    it(`Confirm someone who ${how === "left" ? "left" : "was removed"} can report a message they could see then, and one sent afterwards is not found`, async () => {
      const w = await world();
      const [ana, ben, cal] = [
        await w.person("Ana"),
        await w.person("Ben"),
        await w.person("Cal"),
      ];
      const chatId = await w.start(ana, [ben, cal]);
      const before = await w.say(ben, chatId, "While Cal was here");
      await w.change(chatId, {
        remove: { memberIds: [cal.id], how },
        by: how === "left" ? cal.id : ana.id,
      });
      const after = await w.say(ben, chatId, "After Cal went");

      expect(await w.report(cal, chatId, after)).toEqual(NOT_FOUND);
      expect(await w.reports()).toEqual([]);
      const id = await w.reported(cal, chatId, before);
      expect(texts(await w.rowOf(id))).toEqual(["While Cal was here"]);
    });
  }

  it("Confirm for someone who was in a chat twice, the copy leaves out what was sent while they were out", async () => {
    const w = await world();
    const [ana, ben, cal] = [
      await w.person("Ana"),
      await w.person("Ben"),
      await w.person("Cal"),
    ];
    const chatId = await w.start(ana, [ben, cal]);
    await w.say(ben, chatId, "First time");
    await w.change(chatId, {
      remove: { memberIds: [cal.id], how: "left" },
      by: cal.id,
    });
    await w.say(ben, chatId, "While Cal was out");
    await w.change(chatId, { add: [cal.id], by: ana.id });
    const back = await w.say(ben, chatId, "Second time");

    const id = await w.reported(cal, chatId, back);

    expect(texts(await w.rowOf(id))).toEqual(["First time", "Second time"]);
  });

  it("Confirm what the reporter's screen showed is sent to the service, and the saved report holds that wording and not a later edit", async () => {
    const w = await world();
    const { ana, ben, chatId, messageId } = await w.pair();
    const at = now().getTime();
    const firstEdit = at + MINUTE;
    const history = ["Seen wording", "Edited after the screen showed it"];
    // The stand-in doesn't edit, so this service answers as the real one does
    // for what the request says the screen showed.
    w.answer((path) => {
      if (!path.endsWith("/report")) return undefined;
      const { seenEdits } = JSON.parse(w.calls.at(-1)!.body);
      const sawLater =
        seenEdits?.[messageId] === undefined ||
        seenEdits[messageId] >= firstEdit + MINUTE;
      return Response.json({
        found: true,
        messages: [
          {
            id: messageId,
            from: ben.id,
            at,
            text: sawLater ? history[1] : history[0],
            earlier: sawLater
              ? [{ text: history[0], until: firstEdit + MINUTE }]
              : [],
            gone: null,
            eventId: null,
            poll: null,
            files: [],
          },
        ],
      });
    });

    w.pass();
    const result = await reportMessage(w.db, ana.actor, {
      id: randomUUID(),
      chatId,
      messageId,
      reason: "spam",
      seenEdits: { [messageId]: null },
    } as never);
    if (!result.ok) throw new Error(JSON.stringify(result));
    const id = (result.data as { id: string }).id;

    const sent = JSON.parse(
      w.calls.find((c) => c.path === `/v1/chats/${chatId}/report`)!.body,
    );
    expect(sent.seenEdits).toEqual({ [messageId]: null });
    expect(texts(await w.rowOf(id))).toEqual(["Seen wording"]);
    expect(JSON.stringify((await w.rowOf(id))!.messages)).not.toContain(
      "Edited after the screen showed it",
    );
  });

  it("Confirm a report with more than 11 seen messages is refused", async () => {
    const w = await world();
    const { ana, chatId, messageId } = await w.pair();
    const seenEdits = Object.fromEntries(
      Array.from({ length: 12 }, () => [randomUUID(), null]),
    );

    const result = await reportMessage(w.db, ana.actor, {
      id: randomUUID(),
      chatId,
      messageId,
      reason: "spam",
      seenEdits,
    } as never);

    expect(result.ok).toBe(false);
    expect(await w.reports()).toEqual([]);
  });

  it("Confirm a report keeps a deleted or removed message's text and an edited one's earlier wording, as the service gives them", async () => {
    const w = await world();
    const { ana, ben, chatId, messageId } = await w.pair();
    // The stand-in neither edits nor deletes, so the answer is made here.
    const base = { from: ben.id, eventId: null, poll: null, files: [] };
    const at = now().getTime();
    const messages = [
      {
        ...base,
        id: randomUUID(),
        at: at - 2 * MINUTE,
        text: "The newest wording",
        earlier: [{ text: "What it said first", until: at - MINUTE }],
        gone: null,
      },
      {
        ...base,
        id: randomUUID(),
        at: at - MINUTE,
        text: "Taken down by a group admin",
        earlier: [],
        gone: "removed",
      },
      {
        ...base,
        id: messageId,
        at,
        text: "Deleted by its sender",
        earlier: [],
        gone: "deleted",
      },
    ];
    w.answer((path) =>
      path.endsWith("/report")
        ? Response.json({ found: true, messages })
        : undefined,
    );

    const id = await w.reported(ana, chatId, messageId);

    expect((await w.rowOf(id))!.messages).toEqual(messages);
    expect(unsent(w).map((c) => c.path)).toEqual([
      `/v1/chats/${chatId}/report`,
    ]);
    expect(JSON.parse(unsent(w)[0]!.body)).toEqual({
      reportId: id,
      messageId,
      reporterId: ana.id,
      photoId: null,
    });
  });
});

// ---- A group ----

/** A named group with a description and a photo, and who set each. */
async function describedGroup(w: World) {
  const [ana, ben, cal] = [
    await w.person("Ana"),
    await w.person("Ben"),
    await w.person("Cal"),
  ];
  const chatId = await w.start(ana, [ben, cal], "A rude name");
  const [chat] = await w.db.select().from(chats).where(eq(chats.id, chatId));
  const setName = chat!.detailsSet!.name!;
  const photo = randomUUID();
  /** Ben writes the description and Cal picks the photo, at this moment. */
  async function describe() {
    w.pass();
    const at = now().toISOString();
    const detailsSet = {
      name: setName,
      description: { memberId: ben.id, at },
      photo: { memberId: cal.id, at },
    };
    await w.db
      .update(chats)
      .set({
        description: "A rude description",
        photoFileId: photo,
        detailsSet,
      })
      .where(eq(chats.id, chatId));
    w.pass();
    return at;
  }
  return { ana, ben, cal, chatId, setName, photo, describe };
}

describe("Reporting a group", () => {
  it("Confirm a report about a group has its name, photo and description, with who set each and when, and no messages", async () => {
    const w = await world();
    const g = await describedGroup(w);
    const at = await g.describe();
    await w.say(g.ben, g.chatId, "A message");

    const id = await w.reported(g.ana, g.chatId, null);

    const row = await w.rowOf(id);
    expect(row).toMatchObject({
      kind: "group",
      chatId: g.chatId,
      reportedMemberId: null,
      reporterMemberId: g.ana.id,
    });
    expect(row!.messages ?? []).toEqual([]);
    expect(row!.groupDetails).toEqual({
      name: {
        value: "A rude name",
        memberId: g.ana.id,
        at: g.setName.at,
      },
      photo: { value: g.photo, memberId: g.cal.id, at },
      description: { value: "A rude description", memberId: g.ben.id, at },
    });
  });

  it("Confirm someone out of a group can report only the details set before they went", async () => {
    const w = await world();
    const g = await describedGroup(w);
    await w.change(g.chatId, {
      remove: { memberIds: [g.cal.id], how: "left" },
      by: g.cal.id,
    });
    await g.describe();

    const id = await w.reported(g.cal, g.chatId, null);

    const details = (await w.rowOf(id))!.groupDetails!;
    expect(details.name).toMatchObject({ value: "A rude name" });
    expect(details.description ?? null).toBeNull();
    expect(details.photo ?? null).toBeNull();
  });
});

describe("Reporting a group's photo to the service", () => {
  /** The photo id the one call to the service for this report carried. */
  const sentPhoto = (w: World, reportId: string) => {
    const body = unsent(w)
      .map((c) => JSON.parse(c.body) as Record<string, unknown>)
      .find((b) => b.reportId === reportId);
    expect(body, "a call for this report").toBeDefined();
    expect(body!, "the call names a photo, or says none").toHaveProperty(
      "photoId",
    );
    return body!.photoId;
  };

  it("Confirm a report about a group sends the id of the photo the report lists, for someone still in it", async () => {
    const w = await world();
    const g = await describedGroup(w);
    await g.describe();

    const id = await w.reported(g.ana, g.chatId, null);

    expect((await w.rowOf(id))!.groupDetails!.photo).toMatchObject({
      value: g.photo,
    });
    expect(sentPhoto(w, id)).toBe(g.photo);
  });

  it("Confirm someone who left a group after its photo was set sends that photo's id with their report", async () => {
    const w = await world();
    const g = await describedGroup(w);
    await g.describe();
    await w.change(g.chatId, {
      remove: { memberIds: [g.ben.id], how: "left" },
      by: g.ben.id,
    });

    const id = await w.reported(g.ben, g.chatId, null);

    expect((await w.rowOf(id))!.groupDetails!.photo).toMatchObject({
      value: g.photo,
    });
    expect(sentPhoto(w, id)).toBe(g.photo);
  });

  it("Confirm someone who left before a group's photo was set sends no photo id, and neither does a group with no photo", async () => {
    const w = await world();
    const g = await describedGroup(w);
    await w.change(g.chatId, {
      remove: { memberIds: [g.ben.id], how: "left" },
      by: g.ben.id,
    });
    await g.describe();

    const late = await w.reported(g.ben, g.chatId, null);
    expect(sentPhoto(w, late)).toBeNull();

    const bare = await w.start(g.ana, [g.ben, g.cal], "Another group");
    const none = await w.reported(g.ana, bare, null);
    expect(sentPhoto(w, none)).toBeNull();
  });

  it("Confirm a report about a message sends no photo id even when its group has a photo", async () => {
    const w = await world();
    const g = await describedGroup(w);
    await g.describe();
    const messageId = await w.say(g.ben, g.chatId, "Something unkind");

    const id = await w.reported(g.ana, g.chatId, messageId);

    const body = JSON.parse(unsent(w)[0]!.body) as Record<string, unknown>;
    expect(body.reportId).toBe(id);
    expect(body.photoId).toBeNull();
  });
});

// ---- The service ----

describe("The messages service can't be reached", () => {
  const ways: [string, (w: World) => void, (w: World) => void][] = [
    [
      "fails",
      (w) => w.service.answerCalls("fail"),
      (w) => w.service.answerCalls("answer"),
    ],
    [
      "never answers",
      (w) => w.service.answerCalls("silent"),
      (w) => w.service.answerCalls("answer"),
    ],
    [
      "isn't set up",
      () => vi.stubEnv("MESSAGES_URL", undefined),
      () => vi.stubEnv("MESSAGES_URL", SERVICE),
    ],
  ];

  for (const [how, breaks, mends] of ways) {
    it(`Confirm when the service ${how}, nothing is saved, the reporter is asked to try again, and trying again works`, async () => {
      const w = await world();
      const { ana, chatId, messageId } = await w.pair();
      const id = randomUUID();
      breaks(w);

      expect(await w.report(ana, chatId, messageId, { id })).toMatchObject({
        ok: false,
        error: "invalid-input",
        fieldErrors: { "": [UNREACHABLE] },
      });
      expect(await w.reports()).toEqual([]);

      mends(w);
      expect(await w.report(ana, chatId, messageId, { id })).toMatchObject({
        ok: true,
        data: { id, existing: false },
      });
      expect(await w.reports()).toHaveLength(1);
    });
  }
});

// ---- Removing the message ----

describe("Removing a reported message", () => {
  it("Confirm removing it makes it removed for everyone in the chat, the report keeps its copy, and the audit log records who and not what", async () => {
    const w = await world();
    const officer = await w.officeHolder("Grace");
    const [ana, ben, cal] = [
      await w.person("Ana"),
      await w.person("Ben"),
      await w.person("Cal"),
    ];
    const chatId = await w.start(ana, [ben, cal]);
    await w.say(ana, chatId, "Hello all");
    const messageId = await w.say(ben, chatId, "Something unkind");
    const reportId = await w.reported(ana, chatId, messageId);
    w.pass();

    expect(
      (await removeReportedMessage(w.db, officer.actor, { reportId })).ok,
    ).toBe(true);
    await w.deliver();

    for (const who of [ana, ben, cal]) {
      const seen = await w.seenBy(who, chatId);
      expect(seen.find((m) => m.id === messageId)).toMatchObject({
        gone: "removed",
      });
      expect(JSON.stringify(seen)).not.toContain("Something unkind");
      expect(JSON.stringify(seen)).toContain("Hello all");
    }
    const row = await w.rowOf(reportId);
    expect(texts(row).at(-1)).toBe("Something unkind");
    expect(row).toMatchObject({
      messageRemovedAt: now(),
      messageRemovedByMemberId: officer.id,
    });
    expect(await w.reportEntries()).toMatchObject([
      {
        action: "message-reports.remove-message",
        summary: "Removed a reported message",
        actorMemberId: officer.id,
        recordType: "message-report",
        recordId: reportId,
      },
    ]);
    expect(JSON.stringify(await w.entries())).not.toContain("unkind");
  });
});

describe("Removing a reported message when the answer is lost", () => {
  it("Confirm when the message is removed but the answer never arrives, trying again says it was removed, by this officer, with one audit entry", async () => {
    const w = await world();
    const officer = await w.officeHolder("Grace");
    const { ana, ben, chatId, messageId } = await w.pair();
    const reportId = await w.reported(ana, chatId, messageId);
    w.pass();
    const answered = fetch;
    let lose = true;
    vi.stubGlobal(
      "fetch",
      async (input: string | URL | Request, init?: RequestInit) => {
        const { pathname } = new URL(new Request(input, init).url);
        const response = await answered(input, init);
        if (lose && pathname.endsWith("/remove")) {
          lose = false;
          throw new TypeError("fetch failed");
        }
        return response;
      },
    );

    expect(
      await removeReportedMessage(w.db, officer.actor, { reportId }),
    ).toMatchObject({ ok: false });
    expect(lose, "the call to remove it was made").toBe(false);
    await w.deliver();
    expect((await w.seenBy(ben, chatId))[0]).toMatchObject({ gone: "removed" });
    expect(canRemove((await w.rowOf(reportId))!)).toBe(true);
    w.pass();

    expect(
      await removeReportedMessage(w.db, officer.actor, { reportId }),
    ).toEqual({ ok: true, data: { removed: true } });
    await w.deliver();
    expect(await w.rowOf(reportId)).toMatchObject({
      messageRemovedAt: now(),
      messageRemovedByMemberId: officer.id,
    });
    expect(await w.reportEntries()).toMatchObject([
      {
        action: "message-reports.remove-message",
        summary: "Removed a reported message",
        actorMemberId: officer.id,
      },
    ]);
  });
});

// ---- Opening, closing and reopening ----

describe("Who works with reports", () => {
  for (const kind of ["an admin", "someone on the executive board"] as const) {
    it(`Confirm ${kind} can open, close and reopen a report, and each is audited naming nobody in it`, async () => {
      const w = await world();
      const officer =
        kind === "an admin"
          ? await w.admin("Grace")
          : await w.officeHolder("Grace");
      const { ana, chatId, messageId } = await w.pair();
      const reportId = await w.reported(ana, chatId, messageId);
      // Reporting writes no entry of its own.
      expect(await w.reportEntries()).toEqual([]);
      expect(await w.lists(officer)).toEqual({ open: [reportId], closed: [] });

      w.pass();
      expect((await openReport(w.db, officer.actor, { reportId })).ok).toBe(
        true,
      );
      w.pass();
      expect((await openReport(w.db, officer.actor, { reportId })).ok).toBe(
        true,
      );
      w.pass();
      const closedAt = now();
      expect(
        (
          await closeReport(w.db, officer.actor, {
            reportId,
            note: "Spoke with them",
          })
        ).ok,
      ).toBe(true);
      expect(await w.rowOf(reportId)).toMatchObject({
        closedAt,
        closedByMemberId: officer.id,
        closingNote: "Spoke with them",
      });
      expect(await w.lists(officer)).toEqual({ open: [], closed: [reportId] });

      w.pass();
      expect((await reopenReport(w.db, officer.actor, { reportId })).ok).toBe(
        true,
      );
      expect((await w.rowOf(reportId))!.closedAt).toBeNull();
      expect(await w.lists(officer)).toEqual({ open: [reportId], closed: [] });

      const written = (await w.reportEntries()).sort(
        (a, b) => a.at.getTime() - b.at.getTime(),
      );
      expect(written.map((e) => [e.action, e.summary])).toEqual([
        ["message-reports.open", "Opened a message report"],
        ["message-reports.open", "Opened a message report"],
        ["message-reports.close", "Closed a message report"],
        ["message-reports.reopen", "Reopened a message report"],
      ]);
      for (const entry of written) {
        expect(entry).toMatchObject({
          actorMemberId: officer.id,
          recordType: "message-report",
          recordId: reportId,
        });
        expect(entry.recordName).not.toMatch(/Ana|Ben|Stone/);
      }
    });
  }

  it("Confirm a member, the reporter, the person reported and an officer who isn't on the executive board get not found", async () => {
    const w = await world();
    const { ana, ben, chatId, messageId } = await w.pair();
    const member = await w.person("Cal");
    const chair = await w.officeHolder("Dee", false);
    const reportId = await w.reported(ana, chatId, messageId);
    const before = await w.rowOf(reportId);

    for (const who of [member, ana, ben, chair]) {
      expect(await w.everyAction(who, reportId, ben.id)).toEqual(
        w.ALL_NOT_FOUND,
      );
      expect(await listReports(w.db, who.actor, {})).toEqual(NOT_FOUND);
    }

    expect(await w.rowOf(reportId)).toEqual(before);
    expect(await w.reportEntries()).toEqual([]);
    expect(await w.sendingOff()).toEqual([]);
    expect((await w.seenBy(ana, chatId)).at(-1)).toMatchObject({ gone: null });
  });

  it("Confirm a report that doesn't exist is not found", async () => {
    const w = await world();
    const officer = await w.admin();
    const pat = await w.person("Pat");

    expect(await w.everyAction(officer, randomUUID(), pat.id)).toEqual(
      w.ALL_NOT_FOUND,
    );
    expect(await w.reportEntries()).toEqual([]);
  });
});

// ---- A report about an officer ----

describe("A report about an officer", () => {
  it("Confirm the officer it's about can't list, open or act on it, while other officers can", async () => {
    const w = await world();
    const other = await w.admin("Grace");
    const ryan = await w.officeHolder("Ryan");
    const ana = await w.person("Ana");
    const chatId = await w.start(ana, [ryan]);
    const messageId = await w.say(ryan, chatId, "Something unkind");
    const reportId = await w.reported(ana, chatId, messageId);
    const before = await w.rowOf(reportId);

    expect(await w.lists(ryan)).toEqual({ open: [], closed: [] });
    expect(await w.everyAction(ryan, reportId, ryan.id)).toEqual(
      w.ALL_NOT_FOUND,
    );
    expect(await w.rowOf(reportId)).toEqual(before);
    expect(await w.reportEntries()).toEqual([]);
    expect(await w.sendingOff()).toEqual([]);
    expect(await w.lists(other)).toEqual({ open: [reportId], closed: [] });

    expect((await closeReport(w.db, other.actor, { reportId })).ok).toBe(true);
    expect(await w.lists(ryan)).toEqual({ open: [], closed: [] });
  });

  it("Confirm the audit log leaves a report's entries, and its count, out for the officer it's about and nobody else", async () => {
    const w = await world();
    const other = await w.admin("Grace");
    const ryan = await w.admin("Ryan");
    const ana = await w.person("Ana");
    const ben = await w.person("Ben");
    const about = async (who: Person) => {
      const chatId = await w.start(ana, [who]);
      const messageId = await w.say(who, chatId, "Something unkind");
      return w.reported(ana, chatId, messageId);
    };
    const onRyan = await about(ryan);
    const onBen = await about(ben);
    for (const reportId of [onRyan, onBen]) {
      for (const act of [
        openReport,
        closeReport,
        reopenReport,
        removeReportedMessage,
      ]) {
        w.pass();
        expect((await act(w.db, other.actor, { reportId })).ok).toBe(true);
      }
    }
    const log = async (who: Person) => {
      const result = await listAuditLog(w.db, who.actor, { pageSize: 100 });
      if (!result.ok) throw new Error(JSON.stringify(result));
      return result.data;
    };
    const countOf = (entries: { recordId: string }[], id: string) =>
      entries.filter((e) => e.recordId === id).length;

    const everyone = await log(other);
    const ryans = await log(ryan);

    expect(countOf(everyone.entries, onRyan)).toBe(4);
    expect(countOf(ryans.entries, onRyan)).toBe(0);
    expect(countOf(ryans.entries, onBen)).toBe(4);
    expect(ryans.total).toBe(everyone.total - 4);
    expect(ryans.entries).toHaveLength(ryans.total);
  });

  it("Confirm whoever set a reported group's name, photo or description can't list or act on the report, or see it in the audit log", async () => {
    const w = await world();
    const other = await w.admin("Grace");
    const g = await describedGroup(w);
    await g.describe();
    const setters = [g.ana, g.ben, g.cal];
    await w.db.insert(admins).values(setters.map((s) => ({ memberId: s.id })));
    const reporter = await w.person("Dee");
    await w.change(g.chatId, { add: [reporter.id], by: g.ana.id });
    const reportId = await w.reported(reporter, g.chatId, null);
    expect((await openReport(w.db, other.actor, { reportId })).ok).toBe(true);

    for (const setter of setters) {
      expect(await w.lists(setter)).toEqual({ open: [], closed: [] });
      expect(await w.everyAction(setter, reportId, setter.id)).toEqual(
        w.ALL_NOT_FOUND,
      );
      const log = await listAuditLog(w.db, setter.actor, { pageSize: 100 });
      expect(log.ok && log.data.entries.map((e) => e.recordId)).not.toContain(
        reportId,
      );
    }
    expect(await w.reportEntries()).toHaveLength(1);
    expect(await w.lists(other)).toEqual({ open: [reportId], closed: [] });
  });
});

// ---- Sending off and on ----

describe("Turning off sending", () => {
  it("Confirm once sending is off the member can't write or start a chat, can still read, and the audit log names them", async () => {
    const w = await world();
    const officer = await w.admin("Grace");
    const { ana, ben, chatId, messageId } = await w.pair();
    const cal = await w.person("Cal");
    const reportId = await w.reported(ana, chatId, messageId);
    const theirs = await w.tab(ben);
    const told: MessagesEvent[] = [];
    theirs.onEvent((event) => told.push(event));
    w.pass();

    expect(
      (
        await turnOffSending(w.db, officer.actor, {
          reportId,
          memberId: ben.id,
        })
      ).ok,
    ).toBe(true);
    await w.deliver();

    expect(await w.sendingOff()).toEqual([
      {
        memberId: ben.id,
        turnedOffAt: now(),
        turnedOffByMemberId: officer.id,
        reportId,
      },
    ]);
    expect(w.service.held.member(ben.id)).toMatchObject({
      mayUse: true,
      maySend: false,
    });
    await vi.waitFor(() =>
      expect(told).toContainEqual(
        expect.objectContaining({
          type: "you",
          you: expect.objectContaining({ maySend: false }),
        }),
      ),
    );
    expect((await w.send(ben, chatId, "Let me in")).reply).toMatchObject({
      type: "refused",
      why: "sending-off",
    });
    expect((await w.seenBy(ben, chatId)).map((m) => m.id)).toEqual([messageId]);
    expect(
      await startChat(w.db, ben.actor, {
        id: randomUUID(),
        memberIds: [cal.id],
      }),
    ).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { "sending-off": [expect.any(String)] },
    });
    expect(await w.db.select().from(chats)).toHaveLength(1);
    expect(
      await startChat(w.db, ben.actor, {
        id: randomUUID(),
        memberIds: [ana.id],
      }),
    ).toMatchObject({ ok: true, data: { id: chatId, existing: true } });
    // The others write as before.
    await w.say(ana, chatId, "Still here");
    expect(await w.reportEntries()).toMatchObject([
      {
        action: "message-reports.turn-off-sending",
        actorMemberId: officer.id,
        recordType: "member",
        recordId: ben.id,
        recordName: expect.stringContaining("Ben"),
      },
    ]);
  });

  it("Confirm turning sending back on lets the member write and start chats again, and is audited", async () => {
    const w = await world();
    const officer = await w.officeHolder("Grace");
    const { ana, ben, chatId, messageId } = await w.pair();
    const cal = await w.person("Cal");
    const reportId = await w.reported(ana, chatId, messageId);
    const input = { reportId, memberId: ben.id };
    expect((await turnOffSending(w.db, officer.actor, input)).ok).toBe(true);
    await w.deliver();
    w.pass();

    expect((await turnOnSending(w.db, officer.actor, input)).ok).toBe(true);
    await w.deliver();

    expect(await w.sendingOff()).toEqual([]);
    expect(w.service.held.member(ben.id)).toMatchObject({ maySend: true });
    await w.say(ben, chatId, "Back again");
    expect(
      (
        await startChat(w.db, ben.actor, {
          id: randomUUID(),
          memberIds: [cal.id],
        })
      ).ok,
    ).toBe(true);
    expect((await w.reportEntries()).map((e) => e.action).sort()).toEqual([
      "message-reports.turn-off-sending",
      "message-reports.turn-on-sending",
    ]);
  });

  it("Confirm sending can be turned off only for the person the report is about", async () => {
    const w = await world();
    const officer = await w.admin("Grace");
    const { ana, chatId, messageId } = await w.pair();
    const cal = await w.person("Cal");
    const reportId = await w.reported(ana, chatId, messageId);

    for (const memberId of [ana.id, cal.id]) {
      expect(
        (await turnOffSending(w.db, officer.actor, { reportId, memberId })).ok,
      ).toBe(false);
    }

    expect(await w.sendingOff()).toEqual([]);
    expect(await w.reportEntries()).toEqual([]);
  });

  it("Confirm for a group report, sending can be turned off for someone who set what was reported and nobody else", async () => {
    const w = await world();
    const officer = await w.admin("Grace");
    const g = await describedGroup(w);
    await g.describe();
    const reporter = await w.person("Dee");
    await w.change(g.chatId, { add: [reporter.id], by: g.ana.id });
    const reportId = await w.reported(reporter, g.chatId, null);

    expect(
      (
        await turnOffSending(w.db, officer.actor, {
          reportId,
          memberId: reporter.id,
        })
      ).ok,
    ).toBe(false);
    expect(await w.sendingOff()).toEqual([]);
    expect(
      (
        await turnOffSending(w.db, officer.actor, {
          reportId,
          memberId: g.ben.id,
        })
      ).ok,
    ).toBe(true);
    expect(await w.sendingOff()).toMatchObject([{ memberId: g.ben.id }]);
  });
});

// ---- Sending off, whether or not a report is kept ----

/** Marks sending as off with no report behind it. */
const offSince = (w: World, who: Person, by: Person, at: Date) =>
  w.db
    .insert(messageSendingOff)
    .values({ memberId: who.id, turnedOffAt: at, turnedOffByMemberId: by.id });

describe("Turning sending on when no report is kept", () => {
  it("Confirm sending can be turned back on after the report is gone, is audited, and does nothing when it's already on", async () => {
    const w = await world();
    const officer = await w.officeHolder("Grace");
    const { ana, ben, chatId, messageId } = await w.pair();
    const reportId = await w.reported(ana, chatId, messageId);
    expect(
      (
        await turnOffSending(w.db, officer.actor, {
          reportId,
          memberId: ben.id,
        })
      ).ok,
    ).toBe(true);
    await w.deliver();
    await w.db.delete(messageReports).where(eq(messageReports.id, reportId));
    w.pass();

    expect(
      await turnOnSending(w.db, officer.actor, { memberId: ben.id }),
    ).toMatchObject({ ok: true, data: { changed: true, name: ben.name } });
    await w.deliver();
    expect(await w.sendingOff()).toEqual([]);
    expect(w.service.held.member(ben.id)).toMatchObject({ maySend: true });
    await w.say(ben, chatId, "Back again");

    w.pass();
    expect(
      await turnOnSending(w.db, officer.actor, { memberId: ben.id }),
    ).toMatchObject({ ok: true, data: { changed: false, name: ben.name } });
    const turnedOn = (await w.reportEntries()).filter(
      (e) => e.action === "message-reports.turn-on-sending",
    );
    expect(turnedOn).toMatchObject([
      { actorMemberId: officer.id, recordType: "member", recordId: ben.id },
    ]);
  });

  it("Confirm only admins and the executive board can turn sending on, never for themselves", async () => {
    const w = await world();
    const grace = await w.admin("Grace");
    const ryan = await w.officeHolder("Ryan");
    const chair = await w.officeHolder("Dee", false);
    const cal = await w.person("Cal");
    const ben = await w.person("Ben");
    for (const who of [ryan, ben]) await offSince(w, who, grace, now());

    for (const [actor, memberId] of [
      [cal, ben.id],
      [chair, ben.id],
      [ben, ben.id],
      [ryan, ryan.id],
      [grace, randomUUID()],
    ] as const) {
      expect(await turnOnSending(w.db, actor.actor, { memberId })).toEqual(
        NOT_FOUND,
      );
    }

    expect((await w.sendingOff()).map((r) => r.memberId).sort()).toEqual(
      idsOf(ryan, ben),
    );
    expect(await w.reportEntries()).toEqual([]);
    expect(await w.db.select().from(notifications)).toEqual([]);
  });

  it("Confirm the list of who has sending off is latest first and leaves out the officer reading, removed members and deleted accounts", async () => {
    const w = await world();
    const grace = await w.admin("Grace");
    const ryan = await w.officeHolder("Ryan");
    const [ben, cal, dee] = [
      await w.person("Ben"),
      await w.person("Cal"),
      await w.person("Dee"),
    ];
    const at = (minutes: number) =>
      new Date(START.getTime() - minutes * MINUTE);
    await offSince(w, ben, grace, at(30));
    await offSince(w, ryan, grace, at(20));
    await offSince(w, cal, grace, at(10));
    await offSince(w, dee, grace, at(5));
    const listed = async (who: Person) => {
      const result = await listReports(w.db, who.actor, {});
      if (!result.ok) throw new Error(JSON.stringify(result));
      return result.data.sendingOff;
    };
    const names = async (who: Person) =>
      (await listed(who)).map((row) => row.member.id);
    const removedAt = (value: Date | null) =>
      w.db
        .update(members)
        .set({ removedAt: value })
        .where(eq(members.id, cal.id));

    expect(
      await deleteAccount(w.db, grace.actor, { memberId: dee.id }),
    ).toMatchObject({ ok: true });
    await removedAt(now());

    expect(await listed(grace)).toMatchObject([
      {
        member: { id: ryan.id, name: ryan.name },
        since: at(20),
        by: { name: grace.name },
      },
      {
        member: { id: ben.id, name: ben.name },
        since: at(30),
        by: { name: grace.name },
      },
    ]);
    expect(await names(ryan)).toEqual([ben.id]);

    await removedAt(null);
    expect(await names(grace)).toEqual([cal.id, ryan.id, ben.id]);
  });
});

describe("Telling a member their sending changed", () => {
  it("Confirm the member is told in HQ each time sending changes, never by push or email, and not when nothing changes", async () => {
    const w = await world();
    const officer = await w.admin("Grace");
    const { ana, ben, chatId, messageId } = await w.pair();
    await withDevice(w, ben);
    const reportId = await w.reported(ana, chatId, messageId);
    const toBen = async () =>
      (
        await w.db
          .select()
          .from(notifications)
          .where(eq(notifications.memberId, ben.id))
      ).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const off = () =>
      turnOffSending(w.db, officer.actor, { reportId, memberId: ben.id });
    const on = () => turnOnSending(w.db, officer.actor, { memberId: ben.id });

    for (const step of [on, off, off, on, on, off]) {
      w.pass();
      expect((await step()).ok).toBe(true);
    }

    const OFF = [
      "ban",
      "Sending messages is turned off for you. Talk to the executive board if you have questions.",
    ];
    const rows = await toBen();
    expect(rows.map((n) => [n.icon, plainText(n.parts as TextPart[])])).toEqual(
      [OFF, ["circle-check", "You can send messages again."], OFF],
    );
    for (const row of rows) {
      expect(row).toMatchObject({ kind: "sending-changed", href: "/messages" });
    }
    expect(JSON.stringify(rows)).not.toMatch(/Grace|Ana|report/i);
    expect(JSON.stringify(rows)).not.toContain(officer.id);
    const ids = new Set(rows.map((n) => n.id));
    expect(
      (await w.db.select().from(outbox)).filter((row) =>
        ids.has((row.payload as { notificationId?: string }).notificationId!),
      ),
    ).toEqual([]);
  });
});

// ---- How long reports stay ----

describe("How long a report stays", () => {
  const JUST_UNDER = new Date("2028-01-15T16:00:00.000Z");
  const A_YEAR_ON = new Date("2028-01-15T18:00:00.000Z");

  /** One report made now and another a day later. */
  async function twoReports(w: World) {
    const { ana, ben, chatId, messageId } = await w.pair();
    const old = await w.reported(ana, chatId, messageId);
    const second = await w.say(ben, chatId, "Again");
    w.pass(24 * 60 * MINUTE);
    const young = await w.reported(ana, chatId, second);
    return { old, young };
  }

  const deletions = (w: World) =>
    w.calls
      .filter((c) => c.method === "DELETE" && c.status === 200)
      .map((c) => c.path);

  it("Confirm a report stays until it's 12 months old, then goes and the service is asked to delete its copies", async () => {
    const w = await world();
    const { old, young } = await twoReports(w);

    w.goTo(JUST_UNDER);
    await deleteOldReports(w.db);
    await w.deliver();
    expect(await w.reports()).toHaveLength(2);
    expect(deletions(w)).toEqual([]);

    // 12 months and an hour after the first, which is under 12 for the second.
    w.goTo(A_YEAR_ON);
    await deleteOldReports(w.db);
    await w.deliver();

    expect((await w.reports()).map((r) => r.id)).toEqual([young]);
    expect(deletions(w)).toEqual([`/v1/reports/${old}`]);
  });

  it("Confirm a report made exactly 12 months ago goes", async () => {
    const w = await world();
    const { ana, chatId, messageId } = await w.pair();
    const reportId = await w.reported(ana, chatId, messageId);
    const made = (await w.rowOf(reportId))!.createdAt;
    const year = new Date(made);
    year.setUTCFullYear(made.getUTCFullYear() + 1);

    w.goTo(year);
    await deleteOldReports(w.db);

    expect(await w.reports()).toEqual([]);
  });

  it("Confirm when the service can't be reached, an old report still goes and the service is asked again later", async () => {
    const w = await world();
    const { old } = await twoReports(w);
    w.goTo(A_YEAR_ON);
    w.service.answerCalls("fail");

    await deleteOldReports(w.db);
    expect((await w.reports()).map((r) => r.id)).not.toContain(old);
    w.service.answerCalls("answer");
    await w.deliver();

    expect(deletions(w)).toEqual([`/v1/reports/${old}`]);
  });

  it("Confirm the daily sweep deletes reports that are 12 months old", async () => {
    const w = await world();
    const { young } = await twoReports(w);
    w.goTo(A_YEAR_ON);

    // Other features' daily work isn't set up here and may fail.
    for (const task of dailyTasks) {
      await task({ db: w.db, qstash: null }).catch(() => {});
    }

    expect((await w.reports()).map((r) => r.id)).toEqual([young]);
  });

  it("Confirm deleting a finished chat keeps a report about one of its messages, with its copy and no chat", async () => {
    const w = await world();
    const ana = await w.person("Ana");
    const ben = await w.person("Ben");
    const cal = await w.person("Cal");
    const chatId = await w.start(ana, [ben, cal], "Made Up Group");
    const messageId = await w.say(ben, chatId, "Something unkind");
    const reportId = await w.reported(ana, chatId, messageId);
    await w.deliver();
    const before = (await w.rowOf(reportId))!;
    expect(before.chatId).toBe(chatId);
    // Everyone left over 12 months ago, so nobody needs the chat.
    const at = new Date(now().getTime() - 397 * 24 * 60 * MINUTE);
    await w.db
      .update(chatMembers)
      .set({ leftAt: at, leftHow: "left" })
      .where(eq(chatMembers.chatId, chatId));
    await w.db.update(chats).set({ emptiedAt: at }).where(eq(chats.id, chatId));

    const qstash = { publish: async () => {}, verify: async () => true };
    for (const task of dailyTasks) {
      // Other features' daily work isn't set up here and may fail.
      await task({ db: w.db, qstash }).catch(() => {});
    }
    await settled();
    // The check, then the deletion it queues.
    await processOutbox(w.db, handlers);
    await w.deliver();

    expect(await w.db.select().from(chats).where(eq(chats.id, chatId))).toEqual(
      [],
    );
    expect(w.service.held.chat(chatId)).toBeNull();
    const after = await w.rowOf(reportId);
    expect(after).toBeDefined();
    expect(after!.messages).toEqual(before.messages);
    expect(after!.chatId).toBeNull();
  });

  it("Confirm deleting the account of the person reported or of the reporter keeps the report and its copy", async () => {
    const w = await world();
    const officer = await w.admin("Grace");
    const { ana, ben, chatId, messageId } = await w.pair();
    const reportId = await w.reported(ana, chatId, messageId);
    const before = await w.rowOf(reportId);

    for (const gone of [ben, ana]) {
      expect(
        await deleteAccount(w.db, officer.actor, { memberId: gone.id }),
      ).toMatchObject({ ok: true });
    }
    await w.deliver();
    await deleteOldReports(w.db);

    expect(await w.rowOf(reportId)).toEqual(before);
    expect(await w.lists(officer)).toEqual({ open: [reportId], closed: [] });
    expect((await openReport(w.db, officer.actor, { reportId })).ok).toBe(true);
  });
});

// ---- What stays private ----

describe("What a report says stays in the report", () => {
  it("Confirm no audit entry and nothing logged holds the message's text, the note, the closing note or the reason", async () => {
    const logged: string[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((a) => inspect(a, { depth: 8 })).join(" "));
      });
    }
    const w = await world();
    const officer = await w.admin("Grace");
    const { ana, ben, chatId, messageId } = await w.pair("TEXT-MARKER-4417");
    const about = { reason: "harassment", note: "NOTE-MARKER-4417" };
    const id = randomUUID();

    // A failed try first, since that's where something is likeliest logged.
    w.service.answerCalls("fail");
    expect((await w.report(ana, chatId, messageId, { id, ...about })).ok).toBe(
      false,
    );
    w.service.answerCalls("answer");
    w.answer((path) =>
      path.endsWith("/report")
        ? Response.json({ found: true, messages: [{ text: about.note }] })
        : undefined,
    );
    expect((await w.report(ana, chatId, messageId, { id, ...about })).ok).toBe(
      false,
    );
    w.answer(undefined);
    const reportId = await w.reported(ana, chatId, messageId, { id, ...about });

    const input = { reportId, memberId: ben.id };
    const steps = [
      () => openReport(w.db, officer.actor, { reportId }),
      () =>
        closeReport(w.db, officer.actor, {
          reportId,
          note: "CLOSING-MARKER-4417",
        }),
      () => reopenReport(w.db, officer.actor, { reportId }),
      () => removeReportedMessage(w.db, officer.actor, { reportId }),
      () => turnOffSending(w.db, officer.actor, input),
      () => turnOnSending(w.db, officer.actor, input),
    ];
    for (const step of steps) {
      w.pass();
      expect((await step()).ok).toBe(true);
    }
    await w.deliver();

    const written = JSON.stringify(await w.entries()) + logged.join("\n");
    expect(await w.reportEntries()).toHaveLength(steps.length);
    expect(written).not.toMatch(/MARKER-4417|harassment/i);
  });
});

// ---- Telling who handles reports ----

const TOLD_KIND = "message-reported";
const SENTENCE = "A member reported a message.";
const SUBJECT = "A member reported a message";

const toldRows = (w: World) =>
  w.db.select().from(notifications).where(eq(notifications.kind, TOLD_KIND));
/** Who was told, once for each notification they got. */
const told = async (w: World) =>
  (await toldRows(w)).map((n) => n.memberId).sort();
const idsOf = (...people: { id: string }[]) => people.map((p) => p.id).sort();

/** The pushes and emails queued for these notifications. */
async function queuedFor(w: World) {
  const mine = new Set((await toldRows(w)).map((n) => n.id));
  return (await w.db.select().from(outbox)).filter((row) =>
    mine.has((row.payload as { notificationId?: string }).notificationId!),
  );
}

/** Gives the member a device to push to, so a push is queued for them. */
async function withDevice(w: World, who: { id: string }) {
  await w.db.insert(pushSubscriptions).values({
    memberId: who.id,
    endpoint: `https://push.test/${who.id}`,
    p256dh: "made-up-key",
    auth: "made-up-auth",
  });
}

/** Leaves a feature on for these members only. */
async function onOnlyFor(
  w: World,
  name: "messages" | "notifications",
  people: { id: string }[],
) {
  await w.db
    .insert(featureSwitches)
    .values({ name, state: "some" })
    .onConflictDoUpdate({
      target: featureSwitches.name,
      set: { state: "some" },
    });
  await w.db
    .insert(featureSwitchAudience)
    .values(people.map((p) => ({ switchName: name, memberId: p.id })));
  clearSwitchCache();
}

/** A member whose position on the executive board was in a term that's over. */
async function pastOfficer(w: World) {
  const m = await w.person("Percy");
  const day = (days: number) =>
    new Date(now().getTime() + days * 24 * 60 * MINUTE)
      .toISOString()
      .slice(0, 10);
  const [term] = await w.db
    .insert(terms)
    .values({
      name: "A term long over",
      startsOn: day(-400),
      endsOn: day(-300),
    })
    .returning();
  const [position] = await w.db
    .insert(positions)
    .values({
      groupId: await w.executiveBoard(),
      name: "Made-up past position",
    })
    .returning();
  await w.db
    .insert(positionHolders)
    .values({ positionId: position!.id, memberId: m.id, termId: term!.id });
  return m;
}

describe("Telling the executive board and admins about a report", () => {
  it("Confirm a report tells each admin and each member of the executive board once, with the flag, the sentence, a link to the report, a push and an email, and nobody else", async () => {
    const w = await world();
    const officers = [await w.admin("Olive"), await w.officeHolder("Grace")];
    await w.officeHolder("Nora", false);
    await w.person("Dee");
    for (const officer of officers) await withDevice(w, officer);
    const { ana, chatId, messageId } = await w.pair();

    const id = await w.reported(ana, chatId, messageId);

    expect(await told(w)).toEqual(idsOf(...officers));
    const queued = await queuedFor(w);
    for (const row of await toldRows(w)) {
      expect(row).toMatchObject({
        icon: "flag",
        href: `/message-reports/${id}`,
      });
      expect(plainText(row.parts as TextPart[])).toBe(SENTENCE);
      const mine = queued.filter(
        (q) =>
          (q.payload as { notificationId: string }).notificationId === row.id,
      );
      expect(mine.map((q) => q.kind).sort()).toEqual([
        "notification-email",
        "push",
      ]);
      expect(
        mine.find((q) => q.kind === "notification-email")!.payload,
      ).toMatchObject({ subject: SUBJECT });
    }
  });

  it("Confirm the same report sent again, or the same message reported again by the same person, tells nobody again, while another person's report does", async () => {
    const w = await world();
    const officer = await w.admin("Olive");
    const [ana, ben, cal] = [
      await w.person("Ana"),
      await w.person("Ben"),
      await w.person("Cal"),
    ];
    const chatId = await w.start(ana, [ben, cal]);
    const messageId = await w.say(ben, chatId, "Unkind");
    const id = randomUUID();

    // Sent twice at once, then again with the same id and with a new one.
    await Promise.all([
      w.report(ana, chatId, messageId, { id }),
      w.report(ana, chatId, messageId, { id }),
    ]);
    await w.report(ana, chatId, messageId, { id });
    await w.report(ana, chatId, messageId);

    expect(await w.reports()).toHaveLength(1);
    expect(await told(w)).toEqual([officer.id]);

    await w.reported(cal, chatId, messageId);
    expect(await told(w)).toEqual([officer.id, officer.id]);
  });

  it("Confirm a report that isn't saved tells nobody, and one that is saved does", async () => {
    const w = await world();
    const officer = await w.admin("Olive");
    const { ana, chatId, messageId } = await w.pair();
    const own = await w.say(ana, chatId, "Mine");
    const outsider = await w.person("Cal");

    w.service.answerCalls("fail");
    expect((await w.report(ana, chatId, messageId)).ok).toBe(false);
    w.service.answerCalls("answer");
    expect((await w.report(ana, chatId, own)).ok).toBe(false);
    expect((await w.report(outsider, chatId, messageId)).ok).toBe(false);
    const noReason = { id: randomUUID(), chatId, messageId };
    expect((await reportMessage(w.db, ana.actor, noReason)).ok).toBe(false);

    expect(await w.reports()).toEqual([]);
    expect(await toldRows(w)).toEqual([]);

    await w.reported(ana, chatId, messageId);
    expect(await told(w)).toEqual([officer.id]);
  });

  it("Confirm a report is saved only if its notification is, so neither is left without the other", async () => {
    const w = await world();
    await w.admin("Olive");
    const { ana, chatId, messageId } = await w.pair();
    await w.db.execute(
      sql.raw(`create function refuse_notification() returns trigger
        language plpgsql as $$ begin raise exception 'refused'; end $$`),
    );
    await w.db.execute(
      sql.raw(`create trigger refuse_notification before insert on notifications
        for each row execute function refuse_notification()`),
    );

    const result = await w
      .report(ana, chatId, messageId)
      .catch(() => undefined);

    expect(result?.ok).not.toBe(true);
    expect(await w.reports()).toEqual([]);
  });

  it("Confirm nobody the report is about is told, even an admin or someone on the executive board", async () => {
    const w = await world();
    const officer = await w.admin("Olive");
    const onBoard = await w.officeHolder("Grace");
    const writer = await w.officeHolder("Ben");
    await w.db.insert(admins).values({ memberId: writer.id });
    const ana = await w.person("Ana");
    const chatId = await w.start(ana, [writer]);
    const messageId = await w.say(writer, chatId, "Unkind");

    await w.reported(ana, chatId, messageId);

    expect(await told(w)).toEqual(idsOf(officer, onBoard));
  });

  it("Confirm for a group's report, nobody who set its name, photo or description is told", async () => {
    const w = await world();
    const officer = await w.admin("Olive");
    const g = await describedGroup(w);
    await g.describe();
    for (const setter of [g.ana, g.ben, g.cal]) {
      await w.db.insert(admins).values({ memberId: setter.id });
    }
    const reporter = await w.person("Dee");
    await w.change(g.chatId, { add: [reporter.id], by: g.ana.id });

    const id = await w.reported(reporter, g.chatId, null);

    expect(await told(w)).toEqual([officer.id]);
    expect((await toldRows(w))[0]).toMatchObject({
      href: `/message-reports/${id}`,
    });
  });

  it("Confirm someone who left the chapter, or whose board position isn't in today's term, isn't told", async () => {
    const w = await world();
    const officer = await w.admin("Olive");
    const onBoard = await w.officeHolder("Grace");
    const goneAdmin = await w.admin("Gus");
    const goneOfficer = await w.officeHolder("Hal");
    for (const gone of [goneAdmin, goneOfficer]) {
      await w.db
        .update(members)
        .set({ removedAt: now() })
        .where(eq(members.id, gone.id));
    }
    await pastOfficer(w);
    const { ana, chatId, messageId } = await w.pair();

    await w.reported(ana, chatId, messageId);

    expect(await told(w)).toEqual(idsOf(officer, onBoard));
  });

  for (const feature of ["messages", "notifications"] as const) {
    it(`Confirm an officer without the ${feature} switch on for them isn't told`, async () => {
      const w = await world();
      const officer = await w.admin("Olive");
      await w.admin("Gus");
      await w.officeHolder("Hal");
      const { ana, ben, chatId, messageId } = await w.pair();
      await onOnlyFor(w, feature, [ana, ben, officer]);

      await w.reported(ana, chatId, messageId);

      expect(await told(w)).toEqual([officer.id]);
    });
  }

  it("Confirm nothing in the notification, its email, its push or what's queued holds the message, the note, the reason, or who reported or wrote it", async () => {
    const w = await world();
    const officer = await w.admin("Olive");
    await withDevice(w, officer);
    const [reporter, writer] = [
      await w.person("Quilla"),
      await w.person("Torvald"),
    ];
    const chatId = await w.start(reporter, [writer]);
    const messageId = await w.say(writer, chatId, "TEXT-MARKER-5521");

    await w.reported(reporter, chatId, messageId, {
      reason: "harassment",
      note: "NOTE-MARKER-5521",
    });

    const rows = await toldRows(w);
    const queued = await queuedFor(w);
    expect(rows).toHaveLength(1);
    expect(queued.map((q) => q.kind).sort()).toEqual([
      "notification-email",
      "push",
    ]);
    const written = JSON.stringify([rows, queued]);
    expect(written).not.toMatch(/MARKER-5521|harassment|Quilla|Torvald/i);
    for (const who of [reporter, writer]) {
      expect(written).not.toContain(who.id);
    }
  });
});

describe("Telling the reporter a report was looked at", () => {
  for (const what of ["message", "group"] as const) {
    it(`Confirm closing a report about a ${what} tells the reporter once, in HQ only, and nobody else, and no other step tells anyone`, async () => {
      const w = await world();
      const officer = await w.admin("Grace");
      let reporter: Person, about: Person, reportId: string;
      if (what === "message") {
        const { ana, ben, chatId, messageId } = await w.pair();
        [reporter, about] = [ana, ben];
        reportId = await w.reported(ana, chatId, messageId);
      } else {
        const g = await describedGroup(w);
        await g.describe();
        reporter = await w.person("Dee");
        about = g.ben;
        await w.change(g.chatId, { add: [reporter.id], by: g.ana.id });
        reportId = await w.reported(reporter, g.chatId, null);
      }
      await withDevice(w, reporter);
      const all = () => w.db.select().from(notifications);
      const before = await all();
      const step = async (result: Promise<{ ok: boolean }>) => {
        w.pass();
        expect((await result).ok).toBe(true);
      };
      const added = async () =>
        (await all()).filter((n) => !before.some((old) => old.id === n.id));

      await step(openReport(w.db, officer.actor, { reportId }));
      if (what === "message") {
        await step(removeReportedMessage(w.db, officer.actor, { reportId }));
      }
      await step(
        turnOffSending(w.db, officer.actor, { reportId, memberId: about.id }),
      );
      // Only the member whose sending changed has been told anything.
      const changed = await added();
      expect(changed).toMatchObject([
        { memberId: about.id, kind: "sending-changed" },
      ]);
      const closing = async () =>
        (await added()).filter((n) => n.id !== changed[0]!.id);

      const close = { reportId, note: "Spoke with them about it" };
      await step(closeReport(w.db, officer.actor, close));

      const sent = await closing();
      expect(sent).toMatchObject([
        {
          memberId: reporter.id,
          kind: "report-looked-at",
          icon: "flag",
          href: null,
        },
      ]);
      expect(plainText(sent[0]!.parts as TextPart[])).toBe(
        `Someone looked at the ${what} you reported. Thank you for telling us.`,
      );
      expect(
        (await w.db.select().from(outbox)).filter(
          (row) =>
            (row.payload as { notificationId?: string }).notificationId ===
            sent[0]!.id,
        ),
      ).toEqual([]);

      await step(reopenReport(w.db, officer.actor, { reportId }));
      await step(closeReport(w.db, officer.actor, close));
      expect(await closing()).toEqual(sent);
    });
  }
});

describe("Choosing push and email for a reported message", () => {
  const listed = async (w: World, who: Person) =>
    (await shownKinds(w.db, await loadAccess(w.db, who.id))).includes(
      TOLD_KIND,
    );

  it("Confirm the settings row is listed only for admins and the executive board", async () => {
    const w = await world();

    expect(await listed(w, await w.admin("Olive"))).toBe(true);
    expect(await listed(w, await w.officeHolder("Grace"))).toBe(true);
    expect(await listed(w, await w.officeHolder("Nora", false))).toBe(false);
    expect(await listed(w, await pastOfficer(w))).toBe(false);
    expect(await listed(w, await w.person("Dee"))).toBe(false);
  });

  it("Confirm the settings row is listed only for someone who has Messages on", async () => {
    const w = await world();
    const officer = await w.admin("Olive");
    const other = await w.admin("Gus");

    await onOnlyFor(w, "messages", [officer]);

    expect(await listed(w, officer)).toBe(true);
    expect(await listed(w, other)).toBe(false);
  });

  for (const channel of ["push", "email"] as const) {
    it(`Confirm push and email start on for a reported message, and turning ${channel} off stops only that one`, async () => {
      const w = await world();
      const officer = await w.admin("Olive");
      await withDevice(w, officer);
      expect((await loadChoices(w.db, officer.id))[TOLD_KIND]).toEqual({
        push: true,
        email: true,
      });

      expect(
        await setNotificationChoice(w.db, officer.actor, {
          kind: TOLD_KIND,
          channel,
          on: false,
        }),
      ).toMatchObject({ ok: true });
      const { ana, chatId, messageId } = await w.pair();
      await w.reported(ana, chatId, messageId);

      // It still shows in HQ.
      expect(await told(w)).toEqual([officer.id]);
      expect((await queuedFor(w)).map((q) => q.kind)).toEqual([
        channel === "push" ? "notification-email" : "push",
      ]);
    });
  }
});
