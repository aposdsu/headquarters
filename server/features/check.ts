import { inGroups } from "../group-members.ts";
import { and, eq, gte, inArray, isNull, lte, or, type SQL } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  featureSwitchAudience,
  featureSwitches,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  terms,
} from "../db/schema.ts";
import { holdsOn, type Access } from "../permissions/check.ts";
import { FEATURES, isFeature, type Feature } from "./list.ts";
import { allIn } from "../in-turn.ts";

type State = "off" | "some" | "everyone";

type Switch = {
  state: State;
  groupIds: Set<string>;
  positionIds: Set<string>;
  accountTypeIds: Set<string>;
  memberIds: Set<string>;
};

/** Each server keeps the switch list for up to a minute. */
const CACHE_MS = 60_000;

// One entry per database: in the app that's the one from getDb(). Weak, so
// a check made inside an action's transaction doesn't keep the transaction.
let cache = new WeakMap<
  Database,
  { readAt: number; switches: Map<string, Switch> }
>();

/** Forgets the switch list, so the next check reads it again. */
export function clearSwitchCache(): void {
  cache = new WeakMap();
}

async function loadSwitches(db: Database): Promise<Map<string, Switch>> {
  const at = now().getTime();
  const hit = cache.get(db);
  if (hit && at - hit.readAt < CACHE_MS) return hit.switches;

  const [rows, audience] = await allIn(db, [
    async () => db.select().from(featureSwitches),
    async () => db.select().from(featureSwitchAudience),
  ]);
  const switches = new Map<string, Switch>();
  for (const row of rows) {
    switches.set(row.name, {
      state: row.state,
      groupIds: new Set(),
      positionIds: new Set(),
      accountTypeIds: new Set(),
      memberIds: new Set(),
    });
  }
  for (const a of audience) {
    const s = switches.get(a.switchName);
    if (!s) continue;
    if (a.groupId) s.groupIds.add(a.groupId);
    if (a.positionId) s.positionIds.add(a.positionId);
    if (a.accountTypeId) s.accountTypeIds.add(a.accountTypeId);
    if (a.memberId) s.memberIds.add(a.memberId);
  }
  cache.set(db, { readAt: at, switches });
  return switches;
}

/** A feature with no switch row yet: off in production, on in development and previews. */
export function defaultState(): State {
  return process.env.VERCEL_ENV === "production" ? "off" : "everyone";
}

const ON_EXCEPT = "on except";

/**
 * The test-only override, APP_SWITCHES: "on", "off", or "on except a,b" for
 * every switch on but the ones named. Null when unset. Never in production
 * (startup.ts).
 */
function forced(): { on: boolean; except: ReadonlySet<string> } | null {
  const setting = process.env.APP_SWITCHES;
  if (!setting) return null;
  if (process.env.VERCEL_ENV === "production") {
    throw new Error(
      "APP_SWITCHES is test-only and can't be used in production.",
    );
  }
  if (setting === "on" || setting === "off") {
    return { on: setting === "on", except: new Set() };
  }
  if (setting !== ON_EXCEPT && !setting.startsWith(`${ON_EXCEPT} `)) {
    throw new Error(
      `APP_SWITCHES must be "on", "off" or "${ON_EXCEPT} <switch>,<switch>", not "${setting}".`,
    );
  }
  const names = setting
    .slice(ON_EXCEPT.length)
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length === 0) {
    throw new Error(
      `APP_SWITCHES says "${ON_EXCEPT}" but names no switch. Name at least one, or use "on".`,
    );
  }
  const unknown = names.filter((name) => !isFeature(name));
  if (unknown.length > 0) {
    throw new Error(
      `APP_SWITCHES names switches that don't exist: ${unknown.join(", ")}.`,
    );
  }
  return { on: true, except: new Set(names) };
}

/** Whether the test-only override turns this feature on or off, or null when unset. */
export function forcedSwitch(feature: Feature): boolean | null {
  const override = forced();
  return override && override.on && !override.except.has(feature);
}

/**
 * Whether the test-only override is set, and turns switches on or off. It
 * leaves out the switches "on except" names, so ask forcedSwitch about a feature.
 */
export function forcedSwitches(): boolean | null {
  return forced()?.on ?? null;
}

/** A feature's state from the (cached) switch list, or its default with no row. */
export async function switchState(
  db: Database,
  feature: Feature,
): Promise<State> {
  return (await loadSwitches(db)).get(feature)?.state ?? defaultState();
}

/**
 * Whether a feature is on for this member. "Some people" is decided from the
 * groups, positions and account type the permission check already loaded, so
 * this reads nothing but the (cached) switch list.
 */
export async function isOn(
  db: Database,
  feature: Feature,
  access: Access | null,
): Promise<boolean> {
  const force = forcedSwitch(feature);
  if (force !== null) return force;
  const s = (await loadSwitches(db)).get(feature);
  const state = s?.state ?? defaultState();
  if (state !== "some") return state === "everyone";
  if (!s || !access) return false;
  return (
    s.memberIds.has(access.memberId) ||
    access.groupIds.some((id) => s.groupIds.has(id)) ||
    access.positionIds.some((id) => s.positionIds.has(id)) ||
    (access.accountTypeId !== null &&
      s.accountTypeIds.has(access.accountTypeId))
  );
}

/**
 * Whether a feature is on for anyone at all: for work HQ does by itself, which
 * carries on for the people a "Some people" switch reaches.
 */
export async function isOnForAnyone(
  db: Database,
  feature: Feature,
): Promise<boolean> {
  return forcedSwitch(feature) ?? (await switchState(db, feature)) !== "off";
}

/**
 * The features that are on for this member only because they were chosen: the
 * ones whose pages show the "Testing" label. Empty while the test-only
 * override forces the switches.
 */
export async function testingFeatures(
  db: Database,
  access: Access | null,
): Promise<Feature[]> {
  if (!access || forcedSwitches() !== null) return [];
  const testing: Feature[] = [];
  for (const { name } of FEATURES) {
    if (
      (await switchState(db, name)) === "some" &&
      (await isOn(db, name, access))
    ) {
      testing.push(name);
    }
  }
  return testing;
}

/** A switch's state as it's saved now, not this server's copy of it. */
async function savedState(db: Database, feature: Feature): Promise<State> {
  const [row] = await db
    .select({ state: featureSwitches.state })
    .from(featureSwitches)
    .where(eq(featureSwitches.name, feature));
  return row?.state ?? defaultState();
}

/**
 * `isOnForAnyone`, read from the database: for work that follows a switch in
 * the same change that saves it.
 */
export async function isOnForAnyoneNow(
  db: Database,
  feature: Feature,
): Promise<boolean> {
  return forcedSwitch(feature) ?? (await savedState(db, feature)) !== "off";
}

/**
 * Whom a switch reaches on a day, read from the database and not from this
 * server's copy: everyone, nobody, or the ids of some people, by the same rules
 * as `isOn`.
 */
async function reachOf(
  db: Database,
  feature: Feature,
  day?: string,
): Promise<"everyone" | "nobody" | Set<string>> {
  const state = await savedState(db, feature);
  if (state !== "some") return state === "everyone" ? "everyone" : "nobody";

  const audience = await db
    .select()
    .from(featureSwitchAudience)
    .where(eq(featureSwitchAudience.switchName, feature));
  const pick = (key: "groupId" | "positionId" | "accountTypeId" | "memberId") =>
    audience.flatMap((a) => (a[key] ? [a[key]] : []));
  const [groupIds, positionIds, accountTypeIds] = [
    pick("groupId"),
    pick("positionId"),
    pick("accountTypeId"),
  ];
  const reached = new Set(pick("memberId"));
  const on = day ?? chapterToday((await getChapterSettings(db)).timeZone);

  const holds: SQL[] = [];
  if (positionIds.length)
    holds.push(inArray(positionHolders.positionId, positionIds));
  if (groupIds.length) holds.push(inGroups(groupIds, "now"));
  if (holds.length) {
    const holders = await db
      .select({ id: positionHolders.memberId })
      .from(positionHolders)
      .innerJoin(positions, eq(positions.id, positionHolders.positionId))
      .innerJoin(terms, eq(terms.id, positionHolders.termId))
      .where(and(holdsOn(db, on), isNull(positions.deletedAt), or(...holds)));
    for (const h of holders) reached.add(h.id);
  }
  if (accountTypeIds.length) {
    const typed = await db
      .select({ id: memberAccountTypes.memberId })
      .from(memberAccountTypes)
      .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
      .where(
        and(
          lte(terms.startsOn, on),
          gte(terms.endsOn, on),
          inArray(memberAccountTypes.accountTypeId, accountTypeIds),
        ),
      );
    for (const m of typed) reached.add(m.id);
  }
  return reached;
}

/**
 * Every member a switch reaches today, each once however many routes reach
 * them: for the Feature switches page's "8 people see it." and "See who".
 */
export async function listReach(
  db: Database,
  feature: Feature,
): Promise<string[]> {
  const reach = await reachOf(db, feature);
  if (reach === "nobody") return [];
  if (reach === "everyone") {
    return (await db.select({ id: members.id }).from(members)).map((m) => m.id);
  }
  return [...reach];
}

/**
 * Whom a feature is on for, as a test of a member's id, or null when it's on
 * for nobody: `isOn` for many people at once, with the test-only override.
 * `day` asks as if today were another day.
 */
export async function whoHas(
  db: Database,
  feature: Feature,
  day?: string,
): Promise<((memberId: string) => boolean) | null> {
  const force = forcedSwitch(feature);
  if (force !== null) return force ? () => true : null;
  const reach = await reachOf(db, feature, day);
  if (reach === "nobody") return null;
  return reach === "everyone" ? () => true : (id) => reach.has(id);
}
