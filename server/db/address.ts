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

/** The database to use: `address`, or in a preview the preview's own beside it. */
export function databaseAddress(
  address: string,
  env: Env = process.env,
): string {
  const name = previewDatabase(env);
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
  const open = openPullRequests.split(",").filter(Boolean);
  // An empty list more likely means it couldn't be read than that none is open.
  if (open.length === 0) return [];
  const keep = new Set(open.map((number) => `preview_${number.trim()}`));
  const own = previewDatabase(env);
  if (own) keep.add(own);
  return names.filter((name) => PREVIEW_DATABASE.test(name) && !keep.has(name));
}
