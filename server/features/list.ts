// The fixed list of feature switches (docs/adr/0013): one per feature still
// being built, in the order the Feature switches page shows them. A typo in a
// name fails the type check instead of silently hiding a feature. A switch is
// removed from here once its feature has been on for everyone for two weeks.

type Entry = {
  readonly name: string;
  /** The feature's name on the Feature switches page. */
  readonly label: string;
  /** What it covers, under the name. */
  readonly covers: string;
};

export const FEATURES = [
  {
    name: "calendar-reading",
    label: "Calendar reading",
    covers:
      "Connecting a Google Calendar, seeing your own events, and showing or hiding each calendar",
  },
] as const satisfies readonly Entry[];

export type Feature = (typeof FEATURES)[number]["name"];

const names: ReadonlySet<string> = new Set(FEATURES.map((f) => f.name));

/** True for a name in the fixed list, such as a value read back from the database. */
export function isFeature(name: string): name is Feature {
  return names.has(name);
}
