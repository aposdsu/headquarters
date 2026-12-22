import { monthDay } from "@/lib/term-changes";
import type { SetupProgress, SetupStep, StepKey } from "@/server/setup";
import type { Gap } from "@/server/setup-gaps";

// The checklist's words and where each step is done, shared by the page and
// the home page's box.

const STEPS: Record<
  StepKey,
  {
    title: string;
    /** While not done. */
    description: string;
    /** The button when it's the next step; optional steps never have one. */
    button?: string;
    href: string;
  }
> = {
  chapter: {
    title: "Chapter details",
    description: "Your chapter's name, timezone, color and logo, in Settings.",
    button: "Open Settings",
    href: "/settings/chapter/general",
  },
  terms: {
    title: "Terms",
    description: "Add the current term with its start and end dates.",
    button: "Add a term",
    href: "/settings/chapter/terms",
  },
  "account-types": {
    title: "Account types",
    description:
      "The kinds of member you have, such as Potential New Member, Active and Alumni.",
    button: "Add account types",
    href: "/settings/chapter/account-types",
  },
  groups: {
    title: "Groups and positions",
    description: "Your executive board, committees and the positions in each.",
    button: "Add groups",
    href: "/groups",
  },
  leaders: {
    title: "Executive board and Treasurer",
    description:
      "Choose which group is your executive board, and which position is the Treasurer.",
    button: "Choose them",
    href: "/setup/leaders",
  },
  roles: {
    title: "Roles",
    description:
      "Look over the starting roles, such as Event organiser, and add your own.",
    href: "/permissions",
  },
  invitations: {
    title: "Invite members",
    description: "Invite people one at a time, or import a spreadsheet.",
    href: "/members/invitations",
  },
};

/** A step's words and where it's done, as the chapter stands now. */
export function stepWords({ key, unmarked }: SetupStep) {
  if (!unmarked) return STEPS[key];
  return {
    ...STEPS[key],
    description: `Open ${unmarked.name} and make it current.`,
    button: `Open ${unmarked.name}`,
    href: `/settings/chapter/terms/${unmarked.id}`,
  };
}

/** "These start on Jan 26, …", while the current term is still ahead. */
export const startsLine = (
  what: "These" | "They",
  { name, startsOn }: NonNullable<SetupProgress["startsLater"]>,
) =>
  `${what} start on ${monthDay(startsOn)}, the first day of ${name}. Until then, only admins can do them.`;

/** How many missing permissions are named before the rest are counted. */
const NAMED = 3;

const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);

/** "Nobody holds Treasurer in Spring 2027 yet.", or null when somebody does. */
function nobodyLine({ name, nobody }: Gap): string | null {
  const is = {
    board: "is on the executive board",
    treasurer: "holds Treasurer",
  };
  return nobody.length
    ? `Nobody ${nobody.map((who) => is[who]).join(" or ")} in ${name} yet.`
    : null;
}

/** What they can't do that term, a sentence each. */
function missingLines({ name, missing }: Gap): string[] {
  const called = { board: "the executive board", treasurer: "the Treasurer" };
  // An admin among them can do everything, so the words leave admins out.
  const say = (admins: boolean, sentence: string) =>
    admins ? `Apart from admins, ${sentence}` : capital(sentence);
  const none = missing.filter((m) => m.all);
  const lines = missing
    .filter((m) => !m.all)
    .map(({ who, admins, permissions }) => {
      const does = permissions.map((p) => p[0]!.toLowerCase() + p.slice(1));
      const more = does.length - NAMED;
      if (more > 0) {
        does.splice(
          NAMED,
          more,
          `do ${more} other thing${more === 1 ? "" : "s"}`,
        );
      }
      const what = [does.slice(0, -1).join(", "), does.at(-1)]
        .filter(Boolean)
        .join(" or ");
      return say(
        admins,
        who === "board"
          ? `nobody on the executive board can ${what} in ${name}.`
          : `the Treasurer can't ${what} in ${name}.`,
      );
    });
  if (!none.length) return lines;
  const who = none.map((m) => called[m.who]).join(" and ");
  return [
    say(
      none.some((m) => m.admins),
      `${who} ${none.length > 1 ? "have" : "has"} no roles for ${name}, so they can't do what officers do in it.`,
    ),
    ...lines,
  ];
}

/** What a term's officers are missing, a sentence each. */
export function gapLines(gap: Gap): string[] {
  const nobody = nobodyLine(gap);
  return [...(nobody ? [nobody] : []), ...missingLines(gap)];
}

export const FINISH_HINT =
  "Finishing gives your executive board, Treasurer and admins their starting permissions.";

/** The required steps: how many there are, how many are done, and the next one. */
export function requiredSteps(steps: SetupStep[]) {
  const required = steps.filter((s) => !s.optional);
  return {
    total: required.length,
    done: required.filter((s) => s.done).length,
    next: required.find((s) => !s.done),
  };
}
