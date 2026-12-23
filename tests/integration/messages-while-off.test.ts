import { and, asc, eq, isNull, like } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { changeChapterSettings } from "@/server/actions/chapter-settings.ts";
import { saveSwitchAsSystemAdmin } from "@/server/actions/feature-switches.ts";
import {
  deleteAccount,
  forcePasswordReset,
  removeMember,
  restoreMember,
} from "@/server/actions/members.ts";
import { startChat } from "@/server/actions/messages.ts";
import { subscribePush } from "@/server/actions/push.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  featureSwitches,
  members,
  outbox,
  signInMethods,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { changeSwitch } from "@/server/features/command.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import messagesWork from "@/server/jobs/work/messages.ts";
import { createTestDb } from "../support/db.ts";

// The live site can have a messages service's address long before the service
// is online. While the switch is off for everyone HQ has nothing to say to it,
// so nothing is queued that could only fail, day after day; and once someone
// has the switch, the service is told everything it missed.

const START = new Date("2027-02-10T14:00:00Z");
const HOUR = 60 * 60_000;
const SERVICE = "https://messages.example.test";

let t: Awaited<ReturnType<typeof createTestDb>>;
let service: ReturnType<typeof createStandIn>;
/** What HQ's calls were about, in order. */
let calls: string[];
let n = 0;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  pinClock(START);
  clearSwitchCache();
  t = await createTestDb();
  for (const name of [
    "force-password-reset",
    "push-notifications",
    "remove-members",
  ]) {
    await t.db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  service = createStandIn({ start: null, now: () => now().getTime() });
  calls = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const { origin, pathname } = new URL(url);
    // Anything else, such as an email that's queued too, goes nowhere.
    if (origin !== SERVICE) return Promise.reject(new TypeError("offline"));
    calls.push(pathname.split("/")[2]!);
    return service.fetch(url, init);
  });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  unpinClock();
  clearSwitchCache();
  await t.close();
});

async function person() {
  const id = `account-${++n}`;
  const email = `${id}@example.test`;
  await t.db.insert(accounts).values({ id, name: "Pat", email });
  await t.db.insert(signInMethods).values({
    id,
    accountId: id,
    providerId: "credential",
    userId: id,
    password: "never-signs-in",
    createdAt: START,
    updatedAt: START,
  });
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: `Rivera${n}`, email, accountId: id })
    .returning({ id: members.id });
  return member!.id;
}
async function officer() {
  const memberId = await person();
  await t.db.insert(admins).values({ memberId });
  return { memberId };
}

async function turn(state: "off" | "some" | "everyone", memberIds?: string[]) {
  const saved = await saveSwitchAsSystemAdmin(t.db, {
    name: "messages",
    state,
    memberIds,
  });
  expect(saved.ok, JSON.stringify(saved)).toBe(true);
}
const publish = vi.fn(async () => {});
const daily = () =>
  messagesWork.daily[0]!.task({
    db: t.db,
    qstash: { publish, verify: async () => true },
  });
const waiting = () =>
  t.db
    .select({ key: outbox.key, kind: outbox.kind })
    .from(outbox)
    .where(and(like(outbox.kind, "messages-%"), isNull(outbox.doneAt)))
    .orderBy(asc(outbox.createdAt));
/** Every job there has been for the service, done or not. */
const everQueued = () => t.db.$count(outbox, like(outbox.kind, "messages-%"));
const deliver = async () => {
  await processOutbox(t.db, handlers);
  expect(await waiting()).toEqual([]);
};
const chat = async (from: string, memberIds: string[]) => {
  const id = crypto.randomUUID();
  const started = await startChat(t.db, { memberId: from }, { id, memberIds });
  expect(started.ok, JSON.stringify(started)).toBe(true);
  return id;
};

it("queues nothing for the service, day after day, while nobody has the switch", async () => {
  await person();
  publish.mockClear();
  for (let day = 0; day < 3; day++) {
    pinClock(new Date(START.getTime() + day * 24 * HOUR));
    await daily();
  }
  expect(await everQueued()).toBe(0);
  expect(publish).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
});

it("queues nothing for any change while nobody has the switch", async () => {
  const by = await officer();
  const [a, b] = [await person(), await person()];
  const done = [
    await changeChapterSettings(t.db, by, { name: "Another Name" }),
    await subscribePush(
      t.db,
      { memberId: a },
      {
        endpoint: "https://fcm.googleapis.com/a",
        keys: { p256dh: "key", auth: "auth" },
      },
    ),
    await forcePasswordReset(t.db, by, { memberId: a }),
    await removeMember(t.db, by, { memberId: a }),
    await restoreMember(t.db, by, { memberId: a }),
    await deleteAccount(t.db, by, { memberId: b }),
  ];
  for (const result of done) expect(result.ok).toBe(true);
  await changeSwitch(t.db, "messages", "off", []);
  await changeSwitch(t.db, "two-step-sign-in", "everyone", []);
  await processOutbox(t.db, handlers);
  const left = await t.db
    .select({ kind: outbox.kind })
    .from(outbox)
    .where(like(outbox.kind, "messages-%"));
  // A switch changed from the command line leaves the app a note, which it
  // reads and has nothing to say about.
  expect(left.filter((r) => r.kind !== "messages-follow")).toEqual([]);
  expect(await waiting()).toEqual([]);
  expect(calls).toEqual([]);
});

it("tells the service its settings and then who has the switch, once the first person does", async () => {
  const a = await person();
  await person();
  await turn("some", [a]);
  await vi.waitFor(async () => expect(await waiting()).toEqual([]));
  expect(calls.slice(0, 2)).toEqual(["settings", "members"]);
  expect(service.held.settings).toMatchObject({
    appUrl: "https://hq.example.test",
  });
  expect(service.held.member(a)).toMatchObject({ mayUse: true });
  // From then on, both go once a day.
  calls = [];
  await daily();
  await deliver();
  expect([...calls].sort()).toEqual(["members", "settings"]);
});

it("still ends the access of whoever had the switch when it goes off", async () => {
  const [a, b] = [await person(), await person()];
  await turn("everyone");
  await chat(a, [b]);
  await deliver();
  const tab = service.connect(a);
  await vi.waitFor(() => expect(tab.state).toEqual({ is: "open" }));
  await turn("off");
  await vi.waitFor(() => expect(tab.state).toEqual({ is: "stopped" }));
  await deliver();
  expect(service.held.member(b)).toMatchObject({ mayUse: false });
  const before = await everQueued();
  await daily();
  expect(await everQueued()).toBe(before);
});

it("drops what's still waiting once the switch has been off for longer than a connection lasts", async () => {
  const a = await person();
  const queue = (key: string, kind: string, ago: number) =>
    t.db.insert(outbox).values({
      key,
      kind,
      payload: {},
      createdAt: new Date(now().getTime() - ago),
      attempts: 5,
    });
  const kinds = ["settings", "chat", "member", "resend", "access", "follow"];
  for (const kind of kinds) {
    await queue(`old ${kind}`, `messages-${kind}`, 24 * HOUR);
  }
  await queue("just now", "messages-access", HOUR);
  await queue("someone's email", "password-reset-email", 24 * HOUR);
  await daily();
  // A member's state and their chats can be taking out a name, so they wait.
  expect((await waiting()).map((r) => r.key).sort()).toEqual([
    "just now",
    "old member",
    "old resend",
  ]);
  expect(await t.db.$count(outbox, eq(outbox.key, "someone's email"))).toBe(1);

  // With the switch on they're all still wanted.
  await turn("some", [a]);
  await queue("old and wanted", "messages-access", 24 * HOUR);
  await daily();
  expect((await waiting()).map((r) => r.key)).toContain("old and wanted");
});

it("brings the chats up to date when the switch comes back", async () => {
  const by = await officer();
  const [a, b, c] = [await person(), await person(), await person()];
  await turn("everyone");
  const group = await chat(a, [b, c]);
  const direct = await chat(a, [b]);
  await deliver();
  await turn("off");
  await deliver();

  const before = await everQueued();
  expect((await removeMember(t.db, by, { memberId: b })).ok).toBe(true);
  expect(await everQueued()).toBe(before);

  await turn("some", [a]);
  await deliver();
  const inIt = (id: string, who: string) =>
    service.held.chat(id)?.people.find((p) => p.memberId === who);
  expect(inIt(group, b)).toMatchObject({ inChat: false, gone: "left-chapter" });
  expect(inIt(direct, b)).toMatchObject({ gone: "left-chapter" });
  expect(service.held.member(a)).toMatchObject({ mayUse: true });
  // Someone still without it, whose state the service had from before.
  expect(service.held.member(c)).toMatchObject({ mayUse: false, devices: [] });
});

it("takes a deleted member's name out even when the service was down and the switch stays off", async () => {
  const by = await officer();
  const [a, b] = [await person(), await person()];
  await turn("everyone");
  const direct = await chat(a, [b]);
  await deliver();
  await turn("off");
  await deliver();

  const theirs = () =>
    service.held.chat(direct)?.people.find((p) => p.memberId === b);
  service.answerCalls("fail");
  expect((await deleteAccount(t.db, by, { memberId: b })).ok).toBe(true);
  await processOutbox(t.db, handlers);
  for (let day = 1; day <= 3; day++) {
    pinClock(new Date(START.getTime() + day * 24 * HOUR));
    await processOutbox(t.db, handlers);
    await daily();
  }
  expect(theirs()?.name).toContain("Pat");

  service.answerCalls("answer");
  await deliver();
  expect(theirs()).toMatchObject({
    name: "Former member",
    gone: "account-deleted",
  });
  expect(service.held.member(b)).toMatchObject({ mayUse: false, devices: [] });
});

it("ends everyone's access in a preview when the command line turns off a switch nobody had set", async () => {
  // Never set, a switch is on in a preview and off on the live site.
  vi.stubEnv("VERCEL_ENV", "preview");
  const a = await person();
  await daily();
  await deliver();
  const tab = service.connect(a);
  await vi.waitFor(() => expect(tab.state).toEqual({ is: "open" }));
  await changeSwitch(t.db, "messages", "off", []);
  await processOutbox(t.db, handlers);
  await vi.waitFor(() => expect(tab.state).toEqual({ is: "stopped" }));
});

it("takes a deleted member's name out of the chats they were in, whatever the switch says", async () => {
  const by = await officer();
  const [a, b] = [await person(), await person()];
  await turn("everyone");
  const direct = await chat(a, [b]);
  await deliver();
  await turn("off");
  await deliver();
  expect((await deleteAccount(t.db, by, { memberId: b })).ok).toBe(true);
  await deliver();
  expect(
    service.held.chat(direct)?.people.find((p) => p.memberId === b),
  ).toMatchObject({ name: "Former member", gone: "account-deleted" });
});
