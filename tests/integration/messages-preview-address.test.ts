// What a preview copy of HQ tells the messages service about itself: its own
// address and the key that lets the service's calls past the preview's
// protection. The service is the stand-in, in place of `fetch`, and the
// database is PGlite.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callPath } from "@/lib/messages/contract.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { accounts, featureSwitches, members } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { sendSettings } from "@/server/messages/jobs.ts";
import { messagesToken } from "@/server/messages/token.ts";
import { createTestDb } from "../support/db.ts";

const SERVICE = "https://messages.test";
const PREVIEW_HOST = "hq-made-up-branch.preview.test";
const BYPASS = "made-up-bypass-value-for-tests-0123";

let close: (() => Promise<void>) | undefined;

beforeEach(() => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-0123456789-abcdefghijklmnop");
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
  vi.stubEnv("VERCEL_AUTOMATION_BYPASS_SECRET", undefined);
  vi.stubEnv("VERCEL_URL", undefined);
  clearSwitchCache();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await close?.();
  close = undefined;
});

const asPreview = () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("VERCEL_URL", PREVIEW_HOST);
  vi.stubEnv("BETTER_AUTH_URL", undefined);
  vi.stubEnv("VERCEL_AUTOMATION_BYPASS_SECRET", BYPASS);
};

async function world(failSettings = false) {
  const t = await createTestDb();
  close = t.close;
  const service = createStandIn({ start: null });
  const settingsPath = callPath("settings");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (failSettings && String(url).endsWith(settingsPath)) {
        throw new TypeError("network down");
      }
      return service.fetch(url, init as RequestInit);
    }),
  );
  await t.db
    .insert(featureSwitches)
    .values({ name: "messages", state: "everyone" });
  clearSwitchCache();
  const id = randomUUID();
  const email = "member1@example.test";
  await t.db.insert(accounts).values({ id, name: "Maya Stone", email });
  const [{ id: memberId }] = await t.db
    .insert(members)
    .values({ firstName: "Maya", lastName: "Stone", email, accountId: id })
    .returning({ id: members.id });
  return { db: t.db, service, memberId, asked: vi.mocked(fetch) };
}

describe("What a preview tells the messages service", () => {
  it("Confirm a preview sends its own address and the bypass key", async () => {
    asPreview();
    const w = await world();
    await sendSettings(w.db);
    expect(w.service.held.settings).toMatchObject({
      appUrl: `https://${PREVIEW_HOST}`,
      appBypass: BYPASS,
    });
  });

  it("Confirm production sends BETTER_AUTH_URL's origin and never the bypass key", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("BETTER_AUTH_URL", "https://hq.made-up.test/some/path");
    vi.stubEnv("VERCEL_AUTOMATION_BYPASS_SECRET", BYPASS);
    const w = await world();
    await sendSettings(w.db);
    expect(w.service.held.settings!.appUrl).toBe("https://hq.made-up.test");
    expect(w.service.held.settings).not.toHaveProperty("appBypass");
    expect(JSON.stringify(w.service.held.settings)).not.toContain(BYPASS);
  });

  it("Confirm a preview sends the settings each time someone gets a token", async () => {
    asPreview();
    const w = await world();
    expect(w.service.held.settings).toBeNull();
    expect(await messagesToken(w.db, { memberId: w.memberId })).not.toBeNull();
    const first = w.service.held.settings!;
    expect(first).toMatchObject({
      appUrl: `https://${PREVIEW_HOST}`,
      appBypass: BYPASS,
    });
    await messagesToken(w.db, { memberId: w.memberId });
    expect(w.service.held.settings!.version).toBeGreaterThan(first.version);
  });

  it("Confirm a preview still gives the token when the settings call fails", async () => {
    asPreview();
    const w = await world(true);
    const given = await messagesToken(w.db, { memberId: w.memberId });
    expect(given).not.toBeNull();
    expect(given!.token).toEqual(expect.any(String));
    expect(
      w.asked.mock.calls.some(([url]) =>
        String(url).endsWith(callPath("settings")),
      ),
    ).toBe(true);
    expect(w.service.held.settings).toBeNull();
    expect(w.service.held.member(w.memberId)).toMatchObject({ mayUse: true });
  });

  it("Confirm production doesn't send the settings when someone gets a token", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("BETTER_AUTH_URL", "https://hq.made-up.test");
    const w = await world();
    expect(await messagesToken(w.db, { memberId: w.memberId })).not.toBeNull();
    expect(w.service.held.settings).toBeNull();
  });
});
