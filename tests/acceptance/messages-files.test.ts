// What HQ does for photos and files in messages: a group's photo, the system
// admin's setting for the space they may take, and what a page may load from
// the messages service. Sending and showing them is the service's own, tested
// beside it.
//
// The service is the stand-in: HQ's signed calls go to it in place of `fetch`,
// and each call's body is kept to say what HQ told it.
//
// The interface these assume:
//   messages.save-details  also takes photoFileId: a file id, or null for none
//   message-settings.save  { mostPeople, spaceGb }, spaceGb from 1 to 100
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CallBody } from "@/lib/messages/contract.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { saveDetails } from "@/server/actions/message-groups.ts";
import { saveMessageSettings } from "@/server/actions/message-settings.ts";
import { startChat } from "@/server/actions/messages.ts";
import {
  accounts,
  auditLog,
  chats,
  featureSwitches,
  members,
  messageSendingOff,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";

const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));

vi.setConfig({ testTimeout: 60_000 });

const SERVICE = "https://messages.example.test";

beforeEach(() => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
});

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  while (background.length) await Promise.all(background.splice(0));
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await close?.();
  close = undefined;
});

async function world() {
  const t = await createTestDb();
  close = t.close;
  const { db } = t;
  const service = createStandIn({ start: null, now: () => Date.now() });
  const told: { path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const body = await request.clone().text();
    const response = await service.fetch(request);
    if (body && response.ok) {
      told.push({
        path: new URL(request.url).pathname,
        body: JSON.parse(body),
      });
    }
    return response;
  });
  await db
    .insert(featureSwitches)
    .values({ name: "messages", state: "everyone" });
  clearSwitchCache();

  async function deliver() {
    while (background.length) await Promise.all(background.splice(0));
    await processOutbox(db, handlers);
  }

  let n = 0;
  async function people(count: number) {
    const made: { memberId: string }[] = [];
    for (let i = 0; i < count; i += 1) {
      const email = `member${++n}@example.test`;
      const accountId = randomUUID();
      await db
        .insert(accounts)
        .values({ id: accountId, name: `P${n} Stone`, email });
      const [{ id }] = await db
        .insert(members)
        .values({ firstName: `P${n}`, lastName: "Stone", email, accountId })
        .returning({ id: members.id });
      made.push({ memberId: id });
    }
    return made;
  }

  async function group(all: { memberId: string }[]) {
    const result = await startChat(db, all[0]!, {
      id: randomUUID(),
      memberIds: all.slice(1).map((one) => one.memberId),
      name: "Rides",
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    await deliver();
    return result.data.id;
  }

  const photoOf = async (chatId: string) =>
    (await db.select().from(chats).where(eq(chats.id, chatId)))[0]!.photoFileId;

  /** What the service was last told about a chat. */
  const chatTold = (chatId: string) =>
    told.filter((call) => call.path === `/v1/chats/${chatId}`).at(-1)!
      .body as CallBody<"chat">;

  const settingsTold = () =>
    (
      told.filter((call) => call.path === "/v1/settings").at(-1)
        ?.body as CallBody<"settings">
    )?.spaceBytes;

  return { db, deliver, people, group, photoOf, chatTold, told, settingsTold };
}

describe("A group's photo", () => {
  it("Confirm saving a group's photo keeps it, leaves one gray line and sends the service a newer state, and it can be taken away", async () => {
    const w = await world();
    const [ana, ben, cal] = await w.people(3);
    const chatId = await w.group([ana!, ben!, cal!]);
    let version = w.chatTold(chatId).state.version;

    const photo = randomUUID();
    for (const photoFileId of [photo, null]) {
      expect(
        await saveDetails(w.db, ben!, { chatId, photoFileId }),
      ).toMatchObject({ ok: true });
      await w.deliver();
      expect(await w.photoOf(chatId)).toBe(photoFileId);
      const { state, lines } = w.chatTold(chatId);
      expect(state.photo).toBe(photoFileId);
      expect(state.name).toBe("Rides");
      expect(state.version).toBeGreaterThan(version);
      version = state.version;
      expect(lines).toEqual([
        expect.objectContaining({
          what: "photographed",
          byMemberId: ben!.memberId,
        }),
      ]);
    }

    // The same again, and a change that says nothing about it.
    await saveDetails(w.db, ana!, { chatId, photoFileId: photo });
    await w.deliver();
    const calls = w.told.length;
    await saveDetails(w.db, ana!, { chatId, photoFileId: photo });
    await w.deliver();
    expect(w.told).toHaveLength(calls);
    await saveDetails(w.db, ana!, { chatId, name: "Lifts" });
    await w.deliver();
    expect(await w.photoOf(chatId)).toBe(photo);
  });

  it("Confirm someone outside the group, with sending off, or not a group admin of more than 20 can't set its photo, and only a file id is taken", async () => {
    const w = await world();
    const all = await w.people(21);
    const [admin, plain] = all;
    const [outsider] = await w.people(1);
    const chatId = await w.group(all);
    const small = await w.group([admin!, plain!, all[2]!, outsider!]);
    await w.db
      .insert(messageSendingOff)
      .values({ memberId: outsider!.memberId });
    const calls = w.told.length;

    const refused = [
      [plain!, chatId, randomUUID()],
      [outsider!, chatId, randomUUID()],
      [outsider!, small, randomUUID()],
      [admin!, chatId, "not-a-file"],
    ] as const;
    for (const [who, chat, photoFileId] of refused) {
      expect(
        await saveDetails(w.db, who, { chatId: chat, photoFileId }),
      ).toMatchObject({ ok: false });
    }
    await w.deliver();
    expect(await w.photoOf(chatId)).toBeNull();
    expect(await w.photoOf(small)).toBeNull();
    expect(w.told).toHaveLength(calls);

    expect(
      await saveDetails(w.db, admin!, { chatId, photoFileId: randomUUID() }),
    ).toMatchObject({ ok: true });
  });
});

describe("Space for photos and files", () => {
  it("Confirm the system admin's space, from 1 to 100 GB, is recorded and told to the service", async () => {
    // Only the live app sends settings, so a preview never changes the shared
    // service.
    vi.stubEnv("VERCEL_ENV", "production");
    const w = await world();
    let saves = 0;
    for (const spaceGb of [37, 1, 100]) {
      expect(
        await saveMessageSettings(w.db, { mostPeople: null, spaceGb }),
      ).toMatchObject({ ok: true });
      await w.deliver();
      expect(w.settingsTold()).toBe(spaceGb * 1e9);
      saves += 1;
    }
    const audit = await w.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "message-settings.save"));
    expect(audit).toHaveLength(saves);
    expect(audit.map((entry) => entry.actorKind)).toEqual(
      Array(saves).fill("system-admin"),
    );
    expect(audit.some((entry) => entry.summary.includes("37"))).toBe(true);

    for (const spaceGb of [0, 101, 2.5]) {
      expect(
        await saveMessageSettings(w.db, { mostPeople: null, spaceGb }),
        String(spaceGb),
      ).toMatchObject({
        ok: false,
        error: "invalid-input",
        fieldErrors: { spaceGb: ["Enter a number from 1 to 100."] },
      });
    }
    await w.deliver();
    expect(w.settingsTold()).toBe(100 * 1e9);
  });
});

describe("What a page may load from the messages service", () => {
  async function directives(address: string | undefined) {
    vi.stubEnv("MESSAGES_URL", address);
    vi.resetModules();
    const { contentSecurityPolicy } = await import("@/server/csp.ts");
    return Object.fromEntries(
      contentSecurityPolicy()
        .split("; ")
        .map((directive) => {
          const [name, ...sources] = directive.split(" ");
          return [name!, sources.filter(Boolean)];
        }),
    );
  }

  it("Confirm pages may show its pictures and send to it at exactly its address, and nothing is added without one", async () => {
    const without = await directives(undefined);
    const withIt = await directives(`${SERVICE}/some/path`);
    const added = (name: string) =>
      withIt[name]!.filter((source) => !without[name]!.includes(source));

    expect(added("img-src")).toEqual([SERVICE]);
    expect(added("connect-src")).toEqual([
      SERVICE,
      "wss://messages.example.test",
    ]);
    for (const name of Object.keys(without)) {
      if (name === "img-src" || name === "connect-src") continue;
      expect(withIt[name], name).toEqual(without[name]);
    }
    expect(JSON.stringify(without)).not.toContain("messages");
  });
});
