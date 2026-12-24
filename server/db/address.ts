import { DEV_DATABASE, siteOf } from "../site.ts";

type Env = Record<string, string | undefined>;

/** The name of a preview's own database: its pull request's number. */
export const PREVIEW_DATABASE = /^preview_\d+$/;

/**
 * This preview's own database, or null everywhere else. Each pull request's
 * preview has one beside the shared development database, so its changes to
 * the tables never reach another preview. Its workflow sets the name.
 */
export function previewDatabase(env: Env = process.env): string | null {
  const name = env.PREVIEW_DATABASE;
  if (!name || env.VERCEL_ENV !== "preview") return null;
  if (!PREVIEW_DATABASE.test(name)) {
    throw new Error(
      `PREVIEW_DATABASE is "${name}", but a preview's database is named preview_ and its pull request's number.`,
    );
  }
  return name;
}

/** This deployment's own database beside the shared one: a preview's, or the dev site's. */
export function ownDatabase(env: Env = process.env): string | null {
  return previewDatabase(env) ?? (siteOf(env) === "dev" ? DEV_DATABASE : null);
}

/** The database to use: `address`, or this deployment's own beside it. */
export function databaseAddress(
  address: string,
  env: Env = process.env,
): string {
  const name = ownDatabase(env);
  if (!name) return address;
  const url = new URL(address);
  url.pathname = `/${name}`;
  return url.toString();
}

/** The previews' databases nobody needs: their pull requests aren't open any more. */
export function finishedPreviewDatabases(
  names: string[],
  openPullRequests: string,
  env: Env = process.env,
): string[] {
  const open = openPullRequests.split(",").filter(Boolean).map(Number);
  // An empty list more likely means it couldn't be read than that none is open.
  if (open.length === 0) return [];
  const own = previewDatabase(env);
  return names.filter((name) => {
    if (!PREVIEW_DATABASE.test(name) || name === own) return false;
    const number = Number(name.slice("preview_".length));
    // Numbers only go up, so a higher one than any listed was opened after the
    // list was made, by a preview building at the same time.
    return !open.includes(number) && number < Math.max(...open);
  });
}

/** The modes pg treats as `verify-full` today, and the next major version won't. */
const WEAKER = ["prefer", "require", "verify-ca"];

/**
 * A database's address for pg, asking by name for what pg does with it: check
 * the server's certificate and that it's for this server. Neon's addresses say
 * `sslmode=require`. pg 8 checks both for that anyway and warns; from pg 9 it
 * would encrypt without checking who answers, as Postgres's own tools do. An
 * address with no `sslmode`, such as a database on this computer, or one that
 * asks for Postgres's own meaning, stays as it is.
 */
export function verifiedAddress(address: string): string {
  if (/[?&]uselibpqcompat=true(&|$)/.test(address)) return address;
  return address.replace(
    /([?&]sslmode=)([^&]*)/,
    (whole, key: string, mode: string) =>
      WEAKER.includes(mode) ? `${key}verify-full` : whole,
  );
}
