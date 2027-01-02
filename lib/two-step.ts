import { plural } from "./counted-words.ts";

// The system admin's two-step sign-in rules, shared by the server and the
// settings form. Each of "For everyone" and "For admins" is Off (nobody is
// asked), Optional (each person can turn it on in Settings) or Required.

export const TWO_STEP_LEVELS = ["off", "optional", "required"] as const;
export type TwoStepLevel = (typeof TWO_STEP_LEVELS)[number];

export type TwoStepSettings = {
  everyone: TwoStepLevel;
  admins: TwoStepLevel;
  /** An authenticator app is allowed. */
  app: boolean;
  /** A code sent by email is allowed. */
  email: boolean;
};

export const TWO_STEP_DEFAULTS: Readonly<TwoStepSettings> = {
  everyone: "off",
  admins: "off",
  app: true,
  email: false,
};

const rank = (level: TwoStepLevel) => TWO_STEP_LEVELS.indexOf(level);

/** The higher of two levels: admins never get less than everyone. */
export const higher = (a: TwoStepLevel, b: TwoStepLevel) =>
  rank(a) >= rank(b) ? a : b;

/** What "For admins" may be, given "For everyone". */
export const adminLevels = (everyone: TwoStepLevel) =>
  TWO_STEP_LEVELS.filter((level) => rank(level) >= rank(everyone));

const word = { off: "Off", optional: "Optional", required: "Required" };

/** The Settings group's summary line, admins first. */
export function twoStepSummary({ everyone, admins }: TwoStepSettings) {
  if (admins === everyone) return `${word[admins]} for admins and members`;
  return `${word[admins]} for admins, ${word[everyone].toLowerCase()} for members`;
}

type SetUpCounts = { setUp: number; notSetUp: number };
/** How many have and haven't set it up. "Everyone" counts the admins too. */
export type TwoStepCounts = { everyone: SetUpCounts; admins: SetUpCounts };

/** Something new rules do to people as soon as they're saved. */
export type TwoStepChange = {
  /** "members" when the admins' is on before and after. */
  who: "everyone" | "members" | "admins";
  /**
   * Those who haven't set it up are held back, those who have aren't asked any
   * more, or those who had before it was Off are asked again.
   */
  kind: "require" | "turn-off" | "turn-on";
  /** Turned on by requiring it. */
  required?: boolean;
  /** Never 0: with nobody to tell about, there's nothing to ask. */
  count: number;
};

/**
 * What saving asks first. Everyone's setting speaks for the admins too when
 * theirs changes with it, and leaves them out of the count when it doesn't.
 */
export function changesToConfirm(
  saved: TwoStepSettings,
  next: TwoStepSettings,
  counts: TwoStepCounts,
): TwoStepChange[] {
  const changes = (["everyone", "admins"] as const).flatMap(
    (setting): TwoStepChange[] => {
      const level = next[setting];
      if (level === "optional" || saved[setting] === level) return [];
      const together =
        next.everyone === next.admins &&
        saved.everyone !== level &&
        saved.admins !== level;
      if (setting === "admins" && together) return [];
      const has = level === "required" ? "notSetUp" : "setUp";
      const count =
        counts[setting][has] -
        (setting === "everyone" && !together ? counts.admins[has] : 0);
      return level === "required"
        ? [{ who: setting, kind: "require", count }]
        : [
            {
              who: setting === "everyone" && !together ? "members" : setting,
              kind: "turn-off",
              count,
            },
          ];
    },
  );
  return [...changes, ...turnedOn(saved, next, counts)].filter(
    (change) => change.count > 0,
  );
}

/** Who goes from Off to being asked, so what they set up before counts again. */
function turnedOn(
  saved: TwoStepSettings,
  next: TwoStepSettings,
  counts: TwoStepCounts,
): TwoStepChange[] {
  const turnsOn = (setting: keyof TwoStepCounts) =>
    saved[setting] === "off" && next[setting] !== "off";
  const setting = turnsOn("everyone") ? "everyone" : "admins";
  if (!turnsOn(setting)) return [];
  const membersOnly = setting === "everyone" && !turnsOn("admins");
  return [
    {
      who: membersOnly ? "members" : setting,
      kind: "turn-on",
      required: next[setting] === "required",
      count: counts[setting].setUp - (membersOnly ? counts.admins.setUp : 0),
    },
  ];
}

/** How many backup codes a set holds. */
export const BACKUP_CODE_COUNT = 10;

/** What making new backup codes does to the ones left. */
export const newCodesText = (left: number) =>
  left === 0
    ? "You've used all your codes."
    : `Your ${plural(left, "unused code")} ${left === 1 ? "stops" : "stop"} working.`;

/** Better Auth's error for a code that wasn't right. */
export const INVALID_CODE = "INVALID_CODE";
