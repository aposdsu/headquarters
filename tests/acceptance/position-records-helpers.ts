// The chapter the tests of positions' records and of disabling share: four
// terms, an executive board and two committees, an admin, and an officer who
// manages groups but can't change permissions.
import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { expect, vi } from "vitest";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  auditLog,
  chapterSettings,
  featureSwitches,
  grants,
  groups,
  members,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  signInMethods,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadLeaders } from "@/server/group-members.ts";
import { createTestDb } from "../support/db.ts";

export const IN_SPRING = new Date("2027-02-10T20:00:00Z");
/** After Spring 2027's last day, before Fall 2027's first. */
export const IN_SUMMER = new Date("2027-06-01T20:00:00Z");

// Loaded when used, so each test fails on its own while one of these is missing.
export const changes = () => import("@/server/actions/position-changes.ts");
export const history = () => import("@/server/position-history.ts");
export const impact = () => import("@/server/position-impact.ts");

/** A refusal whose words are these, as a whole. */
export const refused = (words: string, field = "") => ({
  ok: false,
  error: "invalid-input",
  fieldErrors: { [field]: [words] },
});

/** The action must have saved; answers its result. */
export async function saved<R extends { ok: boolean }>(result: Promise<R>) {
  const r = await result;
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  return r as Extract<R, { ok: true }>;
}

export async function startChapter() {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("MESSAGES_URL", "https://messages.test");
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
  const standIn = createStandIn({ start: null, now: () => Date.now() });
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) =>
    standIn.fetch(new Request(input, init)),
  );
  clearSwitchCache();
  pinClock(IN_SPRING);
  const t = await createTestDb();
  const db = t.db;

  await db
    .insert(featureSwitches)
    .values(
      [
        "groups-and-positions",
        "chapter-setup",
        "roles-and-grants",
        "ledger",
        "messages",
        "transitions",
      ].map((name) => ({ name, state: "everyone" as const })),
    );
  await db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });

  const term = async (
    name: string,
    startsOn: string,
    endsOn: string,
    isCurrent = false,
  ) =>
    (
      await db
        .insert(terms)
        .values({ name, startsOn, endsOn, isCurrent })
        .returning()
    )[0]!.id;
  const lastSpring = await term("Spring 2026", "2026-01-20", "2026-05-15");
  const fall = await term("Fall 2026", "2026-08-24", "2026-12-18");
  const spring = await term("Spring 2027", "2027-01-19", "2027-05-14", true);
  const next = await term("Fall 2027", "2027-08-23", "2027-12-17");

  const group = async (name: string, isExecutiveBoard = false) =>
    (await db.insert(groups).values({ name, isExecutiveBoard }).returning())[0]!
      .id;
  const board = await group("Executive Board", true);
  const service = await group("Service Committee");
  const fellowship = await group("Fellowship Committee");

  const position = async (groupId: string, name: string) =>
    (await db.insert(positions).values({ groupId, name }).returning())[0]!.id;
  const vpService = await position(board, "VP Service");
  const vpFellowship = await position(board, "VP Fellowship");
  const chair = await position(service, "Service Chair");
  const scribe = await position(service, "Scribe");
  const host = await position(fellowship, "Host");

  const member = async (firstName: string, withAccount = true) => {
    const email = `${firstName.toLowerCase()}@example.test`;
    let accountId: string | null = null;
    if (withAccount) {
      accountId = randomUUID();
      await db
        .insert(accounts)
        .values({ id: accountId, name: `${firstName} Lee`, email });
      await db.insert(signInMethods).values({
        id: randomUUID(),
        accountId,
        providerId: "credential",
        userId: accountId,
        password: "never-signs-in",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
    const [made] = await db
      .insert(members)
      .values({ firstName, lastName: "Lee", email, accountId })
      .returning({ id: members.id });
    return made!.id;
  };

  const hold = (positionId: string, memberId: string, termId = spring) =>
    db.insert(positionHolders).values({ positionId, memberId, termId });

  /** A new role with these permissions, granted to one target for a term. */
  const grant = async (
    name: string,
    permissions: string[],
    to: { groupId?: string; positionId?: string; memberId?: string },
    termId = spring,
  ) => {
    const [role] = await db.insert(roles).values({ name }).returning();
    await db
      .insert(rolePermissions)
      .values(
        permissions.map((permission) => ({ roleId: role!.id, permission })),
      );
    await db.insert(grants).values({ roleId: role!.id, termId, ...to });
    return role!.id;
  };

  const ada = await member("Ada");
  await db.insert(admins).values({ memberId: ada });
  const olive = await member("Olive");
  const ann = await member("Ann");
  const cal = await member("Cal");
  for (const termId of [lastSpring, fall, spring]) {
    await hold(vpService, ann, termId);
    await hold(vpFellowship, cal, termId);
  }
  await grant("Runs groups", ["manage-groups-and-positions"], {
    memberId: olive,
  });

  return {
    db,
    lastSpring,
    fall,
    spring,
    next,
    board,
    service,
    fellowship,
    vpService,
    vpFellowship,
    chair,
    scribe,
    host,
    ada: { memberId: ada },
    olive: { memberId: olive },
    ann,
    cal,
    member,
    hold,
    grant,
    /** The position's row, with its group and whether it's been removed. */
    async row(positionId: string) {
      const [row] = await db
        .select()
        .from(positions)
        .where(eq(positions.id, positionId));
      return row!;
    },
    async holders(positionId: string, termId = spring) {
      const rows = await db
        .select()
        .from(positionHolders)
        .where(
          and(
            eq(positionHolders.positionId, positionId),
            eq(positionHolders.termId, termId),
          ),
        );
      return rows.map((r) => r.memberId).sort();
    },
    /** The position that leads the group, or null. */
    async leader(groupId: string) {
      return (await loadLeaders(db)).get(groupId) ?? null;
    },
    /** What a term's line in the position's history says. */
    async termOf(positionId: string, termId: string) {
      const { positionHistory } = await history();
      const found = await positionHistory(db, positionId);
      return found?.terms.find((x) => x.termId === termId);
    },
    async audit() {
      return db.select().from(auditLog).orderBy(asc(auditLog.at));
    },
    async said() {
      return (await db.select().from(auditLog)).map((r) => r.summary);
    },
    async close() {
      unpinClock();
      clearSwitchCache();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      await t.close();
    },
  };
}

export type Chapter = Awaited<ReturnType<typeof startChapter>>;
