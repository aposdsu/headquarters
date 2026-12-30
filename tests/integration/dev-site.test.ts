import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/version/route.ts";
import { fillDevSite } from "@/scripts/dev-database.ts";
import { readMigrations } from "@/scripts/migrations.ts";
import type { Database } from "@/server/db/index.ts";
import { members, terms } from "@/server/db/schema.ts";
import { seedMembers, seedTerms } from "@/server/db/seed.ts";
import { createTestDb } from "../support/db.ts";

// The dev site's database, and what the dev site says about it.

let t: Awaited<ReturnType<typeof createTestDb>>;
const using = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/server/db/index.ts", async (original) => ({
  ...(await original<object>()),
  getDb: () => using.db as Database,
}));

beforeEach(async () => {
  t = await createTestDb();
  using.db = t.db;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await t.close();
});

const term = async (id: string) =>
  (await t.db.select().from(terms).where(eq(terms.id, id)))[0];

it("puts the made-up chapter in an empty database, once", async () => {
  await fillDevSite(t.db, "2026-12-01");
  await fillDevSite(t.db, "2026-12-01");
  expect(await t.db.$count(members)).toBe(seedMembers.length);
});

it("keeps a current term on each later day, and leaves what people changed", async () => {
  await fillDevSite(t.db, "2026-12-20");
  const [{ id }] = await t.db
    .update(members)
    .set({ firstName: "Changed" })
    .where(eq(members.email, "casey.patel@example.test"))
    .returning();
  // Far enough on that the term has to reach past the next one's dates.
  for (const today of ["2026-12-28", "2027-02-01", "2027-07-01"]) {
    await fillDevSite(t.db, today);
    const current = await term(seedTerms.fall2026.id);
    expect(current.isCurrent && current.endsOn > today, today).toBe(true);
    const next = await term(seedTerms.spring2027.id);
    expect(next.startsOn > current.endsOn, today).toBe(true);
  }
  const [member] = await t.db.select().from(members).where(eq(members.id, id));
  expect(member.firstName).toBe("Changed");
});

it("says which changes its database has had, only when asked", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("VERCEL_GIT_COMMIT_REF", "staging");
  vi.stubEnv("VERCEL_GIT_PULL_REQUEST_ID", undefined);
  vi.stubEnv("PREVIEW_DATABASE", undefined);
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "a".repeat(40));
  vi.stubEnv("VERCEL_URL", "app-abc-team.vercel.app");
  const ask = async (query: string) =>
    (await GET(new Request(`https://dev.example/api/version${query}`))).json();

  const before = t.queries.length;
  expect(await ask("")).toEqual({
    site: "dev",
    commit: "a".repeat(40),
    url: "https://app-abc-team.vercel.app",
  });
  expect(t.queries.length).toBe(before);

  const { migrations } = await ask("?database=1");
  expect([...migrations].sort()).toEqual(
    readMigrations("drizzle")
      .map((m) => m.createdAt)
      .sort(),
  );
});
