import { count } from "drizzle-orm";
import {
  CHAPTER_SETTING_DEFAULTS,
  getChapterSettings,
} from "./chapter-settings.ts";
import type { Database } from "./db/index.ts";
import { admins, systemAdmins } from "./db/schema.ts";
import { isOnForAnyone } from "./features/check.ts";
import { FEATURES } from "./features/list.ts";
import { allIn, mapIn } from "./in-turn.ts";

/** What a new copy of the app needs first, and whether each is done. */
export type GetStarted = {
  nameAndLogo: boolean;
  firstAdmin: boolean;
  features: boolean;
  secondSystemAdmin: boolean;
  /** How many feature switches there are. */
  switches: number;
};

/** Reads how far a new copy of the app is set up, for the System page. */
export async function readGetStarted(db: Database): Promise<GetStarted> {
  const [settings, [adminCount], [systemAdminCount], on] = await allIn(db, [
    () => getChapterSettings(db),
    () => db.select({ n: count() }).from(admins),
    () => db.select({ n: count() }).from(systemAdmins),
    () => mapIn(db, FEATURES, (f) => isOnForAnyone(db, f.name)),
  ]);
  return {
    nameAndLogo:
      settings.name !== CHAPTER_SETTING_DEFAULTS.name ||
      settings.logoFileKey !== null,
    firstAdmin: adminCount.n > 0,
    features: on.some(Boolean),
    secondSystemAdmin: systemAdminCount.n > 1,
    switches: FEATURES.length,
  };
}
