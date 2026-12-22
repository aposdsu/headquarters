import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  describeCalendarSharing,
  shareCalendar,
  unshareCalendar,
} from "@/server/actions/calendars.ts";
import { deleteAccount, removeMember } from "@/server/actions/members.ts";
import {
  calendarSharing,
  forgetStoppedShares,
} from "@/server/calendar-sharing.ts";
import {
  accounts,
  admins,
  auditLog,
  calendarAudiences,
  calendars,
  chapterSettings,
  featureSwitches,
  groups,
  members,
  outbox,
  positions,
  signInMethods,
} from "@/server/db/schema.ts";
import { startEmailChange } from "@/server/email-change.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { calendarShareHandlers } from "@/server/google/calendar-share.ts";
import { CALENDAR_PROVIDER } from "@/server/google/member-calendar.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";

// What the acceptance tests don't reach: requests Google refuses and that are
// tried again later, double presses, and who a private calendar's screen is for.

const EMAIL = "sam@example.com";
const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
};

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
let calendarId: string;
let savedSwitches: string | undefined;
/** Who Google shares the calendar with, and the status it refuses with. */
let shared: Set<string>;
let refuse: number | null;
/** How many times HQ asked Google to share it, and what happens meanwhile. */
let asked: number;
let whileSharing: (() => Promise<void>) | null;

const answer = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status });

const fetchAcl: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.hostname === "oauth2.googleapis.com") {
    return answer(200, { access_token: "token" });
  }
  if (init?.method === "POST") asked++;
  if (refuse) return answer(refuse, { error: {} });
  if (init?.method === "POST") {
    const { scope } = JSON.parse(String(init.body));
    await whileSharing?.();
    shared.add(scope.value);
    return answer(200, { id: `user:${scope.value}` });
  }
  if (init?.method === "DELETE") {
    const rule = decodeURIComponent(url.pathname.split("/").at(-1)!);
    return shared.delete(rule.replace("user:", ""))
      ? answer(204, null)
      : answer(404, { error: {} });
  }
  return answer(200, {
    items: [
      { role: "owner", scope: { type: "user", value: "calendar@hq.test" } },
      { role: "reader", scope: { type: "default" } },
      ...[...shared].map((value) => ({
        role: "reader",
        scope: { type: "user", value },
      })),
    ],
  });
};

const deps = () => ({
  fetch: fetchAcl,
  sleep: async () => {},
  env: { ...process.env, ...env },
});
const deliver = (options?: { maxAttempts: number }) =>
  processOutbox(t.db, calendarShareHandlers(deps()), options);
const share = (email = EMAIL) =>
  shareCalendar(t.db, actor, { calendarId, email });
const unshare = () =>
  unshareCalendar(t.db, actor, { calendarId, email: EMAIL });
const people = async () =>
  (await calendarSharing(t.db, calendarId, deps())).people;

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.spyOn(console, "error").mockImplementation(() => {});
  shared = new Set();
  refuse = null;
  asked = 0;
  whileSharing = null;
  clearSwitchCache();
  t = await createTestDb();
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  actor = { memberId: member!.id };
  await t.db.insert(admins).values(actor);
  await t.db
    .insert(featureSwitches)
    .values({ name: "calendar-sharing", state: "everyone" });
  const [calendar] = await t.db
    .insert(calendars)
    .values({
      name: "Service",
      color: "blue",
      googleCalendarId: "service@group.calendar.google.com",
    })
    .returning();
  calendarId = calendar!.id;
  await saveGoogleConnection(
    t.db,
    {
      account: "calendar",
      email: "calendar@hq.test",
      refreshToken: "refresh-token",
      scopes: ["https://www.googleapis.com/auth/calendar"],
    },
    env,
  );
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

it("a share Google refused doesn't come back after sharing stopped", async () => {
  await share();
  refuse = 403;
  expect(await deliver()).toEqual({ processed: 0, failed: 1 });
  await unshare();
  refuse = null;
  await deliver();
  await deliver();
  expect([...shared]).toEqual([]);
  expect(await people()).toEqual([]);
});

it("sharing again after stopping shares it", async () => {
  await share();
  await unshare();
  await share();
  await deliver();
  expect([...shared]).toEqual([EMAIL]);
  expect(asked).toBe(1);
});

it("sharing again after Google refused asks Google once more, not twice", async () => {
  await share();
  refuse = 403;
  await deliver();
  await share();
  refuse = null;
  asked = 0;
  await deliver();
  await deliver();
  expect([...shared]).toEqual([EMAIL]);
  expect(asked).toBe(1);
});

it("stopping while Google is still being asked to share wins", async () => {
  await share();
  whileSharing = async () => {
    whileSharing = null;
    await unshare();
    await deliver();
  };
  await deliver();
  expect(asked).toBe(1);
  expect([...shared]).toEqual([]);
});

it("pressing twice shares once, with one audit entry that holds no address", async () => {
  await share();
  await share(" SAM@example.com ");
  expect(await t.db.select().from(outbox)).toHaveLength(1);
  const entries = await t.db.select().from(auditLog);
  expect(entries).toHaveLength(1);
  expect(JSON.stringify(entries)).not.toContain(EMAIL);
});

it("someone Google refused stays listed while HQ keeps trying, and can be stopped", async () => {
  await share();
  refuse = 400;
  await deliver();
  refuse = null;
  expect(await people()).toEqual([EMAIL]);
  await unshare();
  await deliver();
  expect(await people()).toEqual([]);
  expect(asked).toBe(1);
});

it("stopping takes someone off the list while the refused share still waits for the daily sweep", async () => {
  await share();
  refuse = 400;
  await deliver();
  refuse = null;
  await unshare();
  expect(await deliver({ maxAttempts: 1 })).toEqual({
    processed: 1,
    failed: 0,
  });
  expect(await people()).toEqual([]);
});

it("someone Google wouldn't stop sharing with is still listed", async () => {
  await share();
  await deliver();
  await unshare();
  expect(await people()).toEqual([]);
  refuse = 403;
  await deliver();
  // Google doesn't answer the page either: HQ's own requests say who.
  expect(await people()).toEqual([EMAIL]);
  refuse = null;
  expect(await people()).toEqual([EMAIL]);
});

it("a private calendar's share screen is only for those who see it and can share it", async () => {
  const [outsider] = await t.db
    .insert(members)
    .values({ firstName: "Ash", lastName: "Vo" })
    .returning();
  await t.db.insert(calendarAudiences).values({ calendarId, ...actor });
  const open = (memberId: string) =>
    describeCalendarSharing(t.db, { memberId }, { calendarId });
  expect(await open(outsider!.id)).toEqual({ ok: false, error: "not-found" });

  // Seeing it isn't enough: it has no public address to show.
  await t.db
    .insert(calendarAudiences)
    .values({ calendarId, memberId: outsider!.id });
  expect(await open(outsider!.id)).toEqual({ ok: false, error: "not-found" });

  await t.db
    .delete(calendarAudiences)
    .where(eq(calendarAudiences.calendarId, calendarId));
  expect(await open(outsider!.id)).toMatchObject({
    ok: true,
    data: { public: true, people: null },
  });
});

it("removing a member stops every share with their address, and HQ then forgets the address", async () => {
  const [sam] = await t.db
    .insert(members)
    .values({ firstName: "Sam", lastName: "Ortiz", email: "Sam@example.com" })
    .returning();
  // Shared through HQ, on a calendar everyone sees.
  await share();
  await share("friend@example.com");
  await deliver();
  // Shared in Google itself, on one only some people see.
  const [board] = await t.db
    .insert(calendars)
    .values({
      name: "Board",
      color: "red",
      googleCalendarId: "board@group.calendar.google.com",
    })
    .returning();
  await t.db
    .insert(calendarAudiences)
    .values({ calendarId: board!.id, memberId: actor.memberId });
  await t.db
    .insert(featureSwitches)
    .values({ name: "remove-members", state: "everyone" });
  clearSwitchCache();

  const removed = await removeMember(t.db, actor, { memberId: sam!.id });
  expect(removed.ok, JSON.stringify(removed)).toBe(true);
  const stops = async () =>
    (await t.db.select().from(outbox))
      .filter((o) => o.kind === "calendar-unshare")
      .map((o) => o.payload as { calendarId: string; email: string });
  expect(
    (await stops()).map((p) => `${p.calendarId} ${p.email}`).sort(),
  ).toEqual([`${board!.id} ${EMAIL}`, `${calendarId} ${EMAIL}`].sort());

  // Not while Google still has to be asked.
  await forgetStoppedShares(t.db);
  expect(await stops()).toHaveLength(2);
  await deliver();
  expect([...shared]).toEqual(["friend@example.com"]);
  await forgetStoppedShares(t.db);
  const left = await t.db.select().from(outbox);
  expect(left.map((o) => (o.payload as { email: string }).email)).toEqual([
    "friend@example.com",
  ]);
});

/** Someone about to leave, whose address may be one HQ still needs. */
async function leaver(email: string, accountId?: string) {
  if (accountId) {
    await t.db
      .insert(accounts)
      .values({ id: accountId, name: "Sam", email: `${accountId}@hq.test` });
  }
  const [sam] = await t.db
    .insert(members)
    .values({ firstName: "Sam", lastName: "Ortiz", email, accountId })
    .returning();
  // One only some people see, so there's a share to stop.
  await t.db
    .insert(calendarAudiences)
    .values({ calendarId, memberId: actor.memberId });
  await t.db
    .insert(featureSwitches)
    .values({ name: "remove-members", state: "everyone" });
  clearSwitchCache();
  return sam!.id;
}

/** The addresses Google is asked to stop sharing with when they leave. */
async function stopped(memberId: string, leave = removeMember) {
  const r = await leave(t.db, actor, { memberId });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return (await t.db.select().from(outbox))
    .filter((o) => o.kind === "calendar-unshare")
    .map((o) => (o.payload as { email: string }).email);
}

const connect = (id: string, userId: string, email: string) =>
  t.db.insert(signInMethods).values({
    id,
    userId,
    accountId: email,
    providerId: CALENDAR_PROVIDER,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

const chapterSetting = (name: string, value: string) =>
  t.db.insert(chapterSettings).values({ name, value });

/** Each way HQ, the chapter or someone staying can still need an address. */
const NEEDED: [string, (address: string) => Promise<unknown>][] = [
  [
    "a position's account",
    async (accountEmail) => {
      const [group] = await t.db
        .insert(groups)
        .values({ name: "Board" })
        .returning();
      await t.db
        .insert(positions)
        .values({ groupId: group!.id, name: "Treasurer", accountEmail });
    },
  ],
  ["the chapter's contact address", (a) => chapterSetting("contactEmail", a)],
  ["the advisor's address", (a) => chapterSetting("advisorEmail", a)],
  ["the sending address", (a) => chapterSetting("sendingEmail", a)],
  ["the files address", (a) => chapterSetting("filesEmail", a)],
  [
    "the account HQ sends from",
    (email) =>
      saveGoogleConnection(
        t.db,
        { account: "sending", email, refreshToken: "r", scopes: [] },
        env,
      ),
  ],
  [
    "a Google account another member connected, such as the same person added again",
    async (email) => {
      await t.db
        .insert(accounts)
        .values({ id: "again", name: "Sam", email: "sam.again@hq.test" });
      await t.db.insert(members).values({
        firstName: "Sam",
        lastName: "Ortiz",
        email: "sam.again@hq.test",
        accountId: "again",
      });
      await connect("theirs", "again", email);
    },
  ],
  [
    "an address another member is changing to",
    async (email) => {
      const [other] = await t.db
        .insert(members)
        .values({ firstName: "Lee", lastName: "Park", email: "lee@hq.test" })
        .returning();
      await startEmailChange(t.db, {
        memberId: other!.id,
        email,
        byMemberId: other!.id,
      });
    },
  ],
];

it.each(NEEDED)("leaves %s its calendars", async (_what, need) => {
  const address = "shared.account@hq.test";
  // Connected as their Google Calendar, so it's one of theirs as well.
  const sam = await leaver("sam.own@hq.test", "sam-account");
  await connect("sams", "sam-account", address);
  await need(address);
  expect(await stopped(sam)).toEqual(
    expect.arrayContaining(["sam.own@hq.test"]),
  );
  const asked = (await t.db.select().from(outbox)).map(
    (o) =>
      o.kind === "calendar-unshare" && (o.payload as { email: string }).email,
  );
  expect(asked).not.toContain(address);
});

it("deleting an account leaves a position's account its calendars too", async () => {
  const address = "shared.account@hq.test";
  const sam = await leaver("sam.own@hq.test", "sam-account");
  await connect("sams", "sam-account", address);
  await NEEDED[0]![1](address);
  expect(await stopped(sam, deleteAccount)).not.toContain(address);
});

it("stops sharing with a Google account only they connected", async () => {
  const sam = await leaver("sam.own@hq.test", "sam-account");
  await connect("sams", "sam-account", "only.theirs@hq.test");
  expect(await stopped(sam)).toContain("only.theirs@hq.test");
});

it("never takes away the calendars' own account, whoever has its address", async () => {
  const [sam] = await t.db
    .insert(members)
    .values({ firstName: "Sam", lastName: "Ortiz", email: "calendar@hq.test" })
    .returning();
  await t.db
    .insert(calendarAudiences)
    .values({ calendarId, memberId: actor.memberId });
  await t.db
    .insert(featureSwitches)
    .values({ name: "remove-members", state: "everyone" });
  clearSwitchCache();
  await removeMember(t.db, actor, { memberId: sam!.id });
  expect(await t.db.$count(outbox)).toBe(0);
});
