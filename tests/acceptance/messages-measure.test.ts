// What HQ tells the messages service about PostHog, so the service can report
// its own errors. HQ's signed calls go to the stand-in service in place of
// `fetch`, and the settings call is read as it was sent.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callPath } from "@/lib/messages/contract.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { now } from "@/server/clock.ts";
import {
  accounts,
  featureSwitches,
  members,
  signInMethods,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import messagesWork from "@/server/jobs/work/messages.ts";
import { createTestDb } from "../support/db.ts";

// What HQ does after it has answered, such as trying a call at once.
const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));

beforeEach(() => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
  vi.stubEnv("MESSAGES_URL", "https://messages.test");
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", undefined);
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", undefined);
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

/**
 * Runs the daily job and its queue with one member who may use Messages (HQ
 * sends nothing while nobody may), and gives back the settings calls made, and
 * whether that member's state was sent.
 */
async function dailySends() {
  const t = await createTestDb();
  close = t.close;
  const service = createStandIn({ start: null, now: () => now().getTime() });
  const bodies: Record<string, unknown>[] = [];
  const paths: string[] = [];
  vi.stubGlobal("fetch", ((input, init) => {
    paths.push(new URL(String(input)).pathname);
    if (String(input).endsWith("/v1/settings") && init?.method === "PUT")
      bodies.push(JSON.parse(String(init.body)));
    return service.fetch(input as string, init);
  }) satisfies typeof fetch);
  await t.db
    .insert(featureSwitches)
    .values({ name: "messages", state: "everyone" });
  clearSwitchCache();

  const accountId = randomUUID();
  const email = "member@example.test";
  await t.db
    .insert(accounts)
    .values({ id: accountId, name: "Pat Stone", email });
  await t.db.insert(signInMethods).values({
    id: randomUUID(),
    accountId,
    providerId: "credential",
    userId: accountId,
    password: "never-signs-in",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Stone", email, accountId })
    .returning({ id: members.id });

  await messagesWork.daily[0]!.task({ db: t.db, qstash: null });
  await processOutbox(t.db, handlers);
  return {
    bodies,
    memberSent: paths.includes(callPath("member", member!.id)),
  };
}

describe("The service's settings", () => {
  it.each([
    [undefined, "https://us.i.posthog.com"],
    ["https://eu.i.posthog.com", "https://eu.i.posthog.com"],
  ])(
    "Confirm the live site tells the service where to report errors (host %s)",
    async (host, address) => {
      vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_made_up");
      vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", host);

      const { bodies } = await dailySends();

      expect(bodies.length).toBeGreaterThan(0);
      for (const body of bodies)
        expect(body.posthog).toEqual({ token: "phc_made_up", address });
    },
  );

  it("Confirm the live site without a PostHog key sends the service nothing about PostHog", async () => {
    const { bodies } = await dailySends();

    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) expect(body).not.toHaveProperty("posthog");
  });

  it("Confirm a preview with a PostHog key sends the service nothing about PostHog", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_made_up");

    const { bodies, memberSent } = await dailySends();

    // The job did reach the service, and still sent no settings.
    expect(memberSent).toBe(true);
    expect(bodies).toEqual([]);
  });
});
