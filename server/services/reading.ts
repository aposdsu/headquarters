// What the Services pages show of one service, as it answered. Plain data, so
// it's kept between visits and handed to the page as it is. Times are ISO
// strings, shown in the chapter's time zone by the page.

export type Figure = {
  name: string;
  /** "71.3 of 100", or a value alone such as "May 24, 2029". */
  value: string;
  /** How much of its limit is used, 0 to 100, for its bar; none without a limit. */
  percent?: number;
  note?: string;
  /** Running out. */
  bad?: boolean;
};

export type Activity = {
  what: string;
  at: string | null;
  detail?: string;
  failed?: boolean;
};

export type Answer = {
  kind: "answer";
  /** From its own status page; null when it has none or it didn't answer. */
  problem: boolean;
  /** The one number that matters most, for the Services table and boxes. */
  usage: string | null;
  /** Running out. */
  usageBad?: boolean;
  figures: Figure[];
  activity: Activity[];
  /** PostHog's people a day, oldest first. */
  peopleADay?: { day: string; people: number }[];
  /** PostHog's most opened pages. */
  pages?: { name: string; visits: number }[];
};

/** The app has no key to read it. Its status page may still say something. */
export type NoKey = { kind: "no-key"; problem: boolean };

/** It has no numbers the app can read, only maybe a status page. */
export type NoNumbers = { kind: "no-numbers"; problem: boolean | null };

export type Reading = Answer | NoKey | NoNumbers;

/** A reading and when it was made: "no-answer" is never kept. */
export type Read =
  | { slug: string; at: string; reading: Reading }
  | { slug: string; at: string; reading: { kind: "no-answer" } };
