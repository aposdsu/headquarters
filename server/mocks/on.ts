import { siteOf } from "../site.ts";

type Env = Record<string, string | undefined>;

/**
 * Whether mocks answer HQ's calls to outside services: always on the dev site,
 * and on a computer with APP_MOCKS=1. Never on the live site: Vercel itself
 * says which site a build is, so no setting can turn them on there. A live
 * build also leaves their code out (load.ts).
 */
export function mocksAreOn(env: Env = process.env): boolean {
  if (siteOf(env) === "live") return false;
  return siteOf(env) === "dev" || (env.APP_MOCKS === "1" && !env.VERCEL_ENV);
}

/**
 * Whether a key is one the mocks made up (settings.ts), which reaches nobody.
 * HQ's own Google accounts have theirs after the address.
 */
export const isMadeUp = (key: string) =>
  /^([^:]+@example\.test:)?made-up-for-the-mocks-/.test(key);
