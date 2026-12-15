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

/** How many backup codes a set holds. */
export const BACKUP_CODE_COUNT = 10;

/** Better Auth's error for a code that wasn't right. */
export const INVALID_CODE = "INVALID_CODE";
