import { count } from "drizzle-orm";
import {
  CHAPTER_SETTING_DEFAULTS,
  getChapterSettings,
} from "./chapter-settings.ts";
import type { Database } from "./db/index.ts";
import { admins, systemAdmins } from "./db/schema.ts";
import { forcedSwitch, isOnForAnyone, switchState } from "./features/check.ts";
import { FEATURES, type Feature } from "./features/list.ts";
import { allIn, mapIn } from "./in-turn.ts";

/** What a new copy of the app needs first, and whether each is done. */
export type GetStarted = {
  nameAndLogo: boolean;
  firstAdmin: boolean;
  features: boolean;
  secondSystemAdmin: boolean;
  admitsAdmins: boolean;
  /** How many feature switches there are. */
  switches: number;
  /** How many of them are on for anyone. */
  switchesOn: number;
  /** The zone the chapter's times are shown in. */
  timeZone: string;
};

/** Reads how far a new copy of the app is set up, for the System page. */
export async function readGetStarted(db: Database): Promise<GetStarted> {
  const [settings, [adminCount], [systemAdminCount], on, admits] = await allIn(
    db,
    [
      () => getChapterSettings(db),
      () => db.select({ n: count() }).from(admins),
      () => db.select({ n: count() }).from(systemAdmins),
      () => mapIn(db, FEATURES, (f) => isOnForAnyone(db, f.name)),
      () => admitsAdmins(db),
    ],
  );
  return {
    nameAndLogo:
      settings.name !== CHAPTER_SETTING_DEFAULTS.name ||
      settings.logoFileKey !== null,
    firstAdmin: adminCount.n > 0,
    features: on.some(Boolean),
    secondSystemAdmin: systemAdminCount.n > 1,
    admitsAdmins: admits,
    switches: FEATURES.length,
    switchesOn: on.filter(Boolean).length,
    timeZone: settings.timeZone,
  };
}

const ADMITTING = [
  "invitations",
  "roles-and-grants",
] as const satisfies Feature[];

export type AdminSwitch = (typeof ADMITTING)[number];

/**
 * Which of the switches adding an admin needs aren't on for everyone yet:
 * accepting an invitation needs Invitations, and giving the admin role needs
 * Roles and grants. Until both are, an invitation would reach someone who
 * can't accept it.
 */
export async function adminsNeed(db: Database): Promise<AdminSwitch[]> {
  const on = await mapIn(db, ADMITTING, async (f) => {
    return forcedSwitch(f) ?? (await switchState(db, f)) === "everyone";
  });
  return ADMITTING.filter((_, i) => !on[i]);
}

/** Whether an admin can be added yet: see adminsNeed. */
export async function admitsAdmins(db: Database): Promise<boolean> {
  return (await adminsNeed(db)).length === 0;
}
