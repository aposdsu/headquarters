// The fixed list of feature switches: one per feature still being built,
// each in its own file under ./entries/ (named after the switch), so adding
// one edits no shared line. A typo in a name fails the type check instead of
// silently hiding a feature. A switch is removed once its feature has been on
// for everyone for two weeks.

import entries from "./entries/index.generated.ts";

/** The boxes the Feature switches page groups the switches into, in its order. */
export const AREAS = [
  { key: "sign-in", label: "Sign-in and accounts" },
  { key: "members", label: "Members and roles" },
  { key: "terms", label: "Terms and requirements" },
  { key: "events", label: "Events and calendars" },
  { key: "money", label: "Money and the store" },
  { key: "news", label: "News, messages and files" },
  { key: "reports", label: "Reports" },
  { key: "running", label: "Running the app" },
] as const;

export type Area = (typeof AREAS)[number]["key"];

type Entry = {
  readonly name: string;
  /** The box it's listed in on the Feature switches page. */
  readonly area: Area;
  /** The feature's name on the Feature switches page. */
  readonly label: string;
  /** What it covers, under the name. */
  readonly covers: string;
  /**
   * The paths its pages live under, such as "/calendar". The proxy answers
   * 404 for them while the switch is off, so each must reach the proxy: its
   * matcher takes every page but built files, images and /api (a test
   * checks). "/events/*" covers the pages under /events but
   * not /events itself; a "*" between slashes stands for any one part, so
   * "/events/" + "*" + "/check-in" is every event's check-in page.
   */
  readonly paths: readonly string[];
  /**
   * Set when visitors reach its pages signed out, so the proxy reads the
   * switch for them too (it skips the read for other signed-out requests).
   */
  readonly signedOut?: true;
  /**
   * Set while the feature can't work yet, whatever its switch says, with why
   * in members' words. It can't be turned on for anyone until it's removed.
   */
  readonly notReady?: string;
};

/** One switch's file under ./entries/: its default export. */
export type FeatureEntry = Entry & {
  /**
   * Where the Feature switches page lists it in its area: lower first, ties
   * by name.
   * Leave gaps so a switch can go between two others.
   */
  readonly order: number;
};

export type Feature = (typeof entries)[number]["name"];

/**
 * The switches in the order the Feature switches page shows them: by each
 * file's order, then by name.
 */
export const FEATURES: readonly (Entry & { readonly name: Feature })[] = [
  ...entries,
]
  .sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : 1))
  .map(({ order: _order, ...entry }) => entry);

const names: ReadonlySet<string> = new Set(FEATURES.map((f) => f.name));

/** True for a name in the fixed list, such as a value read back from the database. */
export function isFeature(name: string): name is Feature {
  return names.has(name);
}

// Test-only pages that stand in for a feature's pages (APP_TEST_PAGES=1).
const TEST_PAGES: Readonly<Record<string, Feature>> = {
  "/test/feature-switch": "calendar-reading",
};

/** True when visitors reach this feature's pages signed out. */
export function reachedSignedOut(feature: Feature): boolean {
  return FEATURES.some((f) => f.name === feature && f.signedOut);
}

/**
 * Whether the path is a feature's path or under it, part by part. A "*"
 * part stands for any one part, so a path ending in "*" is only the pages
 * under the rest.
 */
function under(pathname: string, path: string): boolean {
  const have = pathname.split("/");
  const want = path.split("/");
  if (have.length < want.length) return false;
  return want.every((part, i) =>
    part === "*" ? have[i] !== "" : have[i] === part,
  );
}

/** The feature whose pages include this path, if any. */
export function featureForPath(pathname: string): Feature | null {
  const test = TEST_PAGES[pathname];
  if (test) return test;
  // The longest path wins, so a page under another feature's path can have
  // a switch of its own.
  let found: { feature: Feature; length: number } | null = null;
  for (const f of FEATURES) {
    for (const p of f.paths) {
      if (under(pathname, p) && p.length > (found?.length ?? -1)) {
        found = { feature: f.name, length: p.length };
      }
    }
  }
  return found?.feature ?? null;
}
