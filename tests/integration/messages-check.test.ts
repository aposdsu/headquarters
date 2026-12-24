import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { chats } from "@/server/db/schema.ts";
import { checkChats } from "@/server/messages/retention.ts";
import { createTestDb } from "../support/db.ts";

const SERVICE = "https://messages.example.test";

let t: Awaited<ReturnType<typeof createTestDb>>;
let service: ReturnType<typeof createStandIn>;
/** The chats the service refuses. */
let refused: Set<string>;
/** The chats HQ sent, in order. */
let sent: string[];

beforeEach(async () => {
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  t = await createTestDb();
  service = createStandIn({ start: null });
  refused = new Set();
  sent = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const [, , what, id] = new URL(url).pathname.split("/");
    if (what === "chats") {
      sent.push(id!);
      if (refused.has(id!))
        return Promise.resolve(new Response(null, { status: 503 }));
    }
    return service.fetch(url, init);
  });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await t.close();
});

const groups = async (count: number) =>
  (
    await t.db
      .insert(chats)
      .values(
        Array.from({ length: count }, (_, i) => ({
          kind: "group" as const,
          peopleKey: `made-up-${i}`,
        })),
      )
      .returning({ id: chats.id })
  ).map((chat) => chat.id);

const check = () => checkChats(t.db, (_name, run) => run());

it("sends the other chats when the service can't take one, and still counts as failed", async () => {
  const ids = await groups(4);
  refused.add(ids[0]!);
  await expect(check()).rejects.toThrow("503");
  expect(service.held.chat(ids[0]!)).toBeNull();
  for (const id of ids.slice(1)) expect(service.held.chat(id)).not.toBeNull();
});

it("reports once, without ids, that the service has chats HQ can't explain", async () => {
  const [chatId] = await groups(1);
  await check();
  await t.db.delete(chats);
  const captureException = vi.fn();
  await expect(
    checkChats(t.db, (_name, run) => run(), { captureException }),
  ).rejects.toThrow("nor deleted: 1.");
  expect(captureException).toHaveBeenCalledTimes(1);
  expect(String(captureException.mock.calls[0]![0])).not.toContain(chatId);
  expect(service.held.chat(chatId!)).not.toBeNull();
});

it("stops when the service takes none of them", async () => {
  const ids = await groups(10);
  refused = new Set(ids);
  await expect(check()).rejects.toThrow("503");
  expect(sent).toHaveLength(3);
});
