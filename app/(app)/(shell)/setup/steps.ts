import { startDayHref } from "@/lib/requirements-start";
import { monthDay } from "@/lib/term-changes";
import type {
  SetupProgress,
  SetupStep,
  StepKey,
  TermToReady,
} from "@/server/setup";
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

/** "Nobody holds Treasurer", or null when somebody does. */
function nobodyHolds({ nobody }: Gap): string | null {
  const is = {
    board: "is on the executive board",
    treasurer: "holds Treasurer",
  };
  return nobody.length
    ? `Nobody ${nobody.map((who) => is[who]).join(" or ")}`
    : null;
}

/** "The Treasurer can't manage the ledger", one for each thing missing. */
function whatsMissing({ missing }: Gap): { text: string; none: boolean }[] {
  const called = { board: "the executive board", treasurer: "the Treasurer" };
  // An admin among them can do everything, so the words leave admins out.
  const say = (admins: boolean, sentence: string) =>
    admins ? `Apart from admins, ${sentence}` : capital(sentence);
  const some = missing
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
      const text = say(
        admins,
        who === "board"
          ? `nobody on the executive board can ${what}`
          : `the Treasurer can't ${what}`,
      );
      return { text, none: false };
    });
  const none = missing.filter((m) => m.all);
  if (!none.length) return some;
  const who = none.map((m) => called[m.who]).join(" and ");
  const text = say(
    none.some((m) => m.admins),
    `${who} ${none.length > 1 ? "have" : "has"} no roles`,
  );
  return [{ text, none: true }, ...some];
}

/** What a term's officers are missing, a sentence each. */
export function gapLines(gap: Gap): string[] {
  const nobody = nobodyHolds(gap);
  return [
    ...(nobody ? [`${nobody} in ${gap.name} yet.`] : []),
    ...whatsMissing(gap).map(({ text, none }) =>
      none
        ? `${text} for ${gap.name}, so they can't do what officers do in it.`
        : `${text} in ${gap.name}.`,
    ),
  ];
}

export type ReadyRow = { href: string; title: string; detail: string };

/**
 * The home page's rows for getting a term ready: the same things without the
 * term, which the box's header says, each opening the page that fixes it.
 * Only what this person can fix.
 */
export function readyRows(
  {
    id,
    gap,
    empty,
    started,
    unreviewed,
    noStartDay,
    nothingToCopy,
  }: Omit<TermToReady, "name" | "startsOn">,
  can: {
    roles: boolean;
    positions: boolean;
    settings: boolean;
    dates: boolean;
  },
): ReadyRow[] {
  const assign = `/groups/assign?term=${id}`;
  const rows: ReadyRow[] = [];
  const review = `/settings/chapter/terms/${id}/start`;
  if (can.settings && nothingToCopy) {
    rows.push({
      href: review,
      title: `Nothing ${started ? "carried" : "carries"} over to this term`,
      detail:
        nothingToCopy === "first"
          ? "No term before it has anything set up, so set this one up"
          : "The term before it was deleted, so set this one up",
    });
  }
  const nobody = nobodyHolds(gap);
  if (can.positions && nobody) {
    rows.push({
      href: assign,
      title: `${nobody} yet`,
      detail: "Name someone in Assign positions",
    });
  }
  if (can.roles) {
    rows.push(
      ...whatsMissing(gap).map(({ text }) => ({
        href: `/permissions?tab=grants&term=${id}`,
        title: text,
        detail: "Give them roles in Permissions, under Grants",
      })),
    );
  }
  // A row above already opens the page that fills these.
  if (can.positions && !nobody && empty.length) {
    const named = empty.length > NAMED ? empty.slice(0, 2) : empty.slice(0, -1);
    const last =
      empty.length > NAMED ? `${empty.length - 2} more` : empty.at(-1)!;
    rows.push({
      href: assign,
      title:
        empty.length === 1
          ? "1 position has nobody"
          : `${empty.length} positions have nobody`,
      detail: named.length ? `${named.join(", ")} and ${last}` : last,
    });
  }
  if (can.settings && unreviewed) {
    rows.push({
      href: review,
      title: "Nobody has reviewed what carries over",
      detail: "It starts by itself, with last term's officers",
    });
  }
  if (can.dates && noStartDay) {
    // Placeholder copy, not yet worded by the designer.
    rows.push({
      href: startDayHref(id),
      title: "Nobody has chosen when requirements start",
      detail: "Until someone does, nobody is behind or reminded",
    });
  }
  return rows;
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
