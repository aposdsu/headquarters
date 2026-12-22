import { and, eq, isNull } from "drizzle-orm";
import { addDays, dayDate } from "../lib/term-dates.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { memberAccountTypes, members } from "./db/schema.ts";
import { deliverSoon, queuedWorkIn } from "./jobs/outbox.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import type { TextPart } from "./notifications/model.ts";
import { sendNotification } from "./notifications/send.ts";
import { withNotificationsOn } from "./notifications/switch.ts";
import {
  behindOnceCounted,
  memberProgress,
  type ProgressRow,
} from "./progress.ts";
import { getTerm, termIncludingToday } from "./terms.ts";

// Telling members they're behind, from the daily sweep: a summary once a week
// of everything they're behind on, and one "You're behind" email some days
// before the term ends. An event they've been to that nobody has closed yet
// counts as done here: a member can't close it, so isn't chased for it. A key
// per member and week (or term) makes a second run of the sweep send nothing.

const SUBJECT_MAX = 200;
/** No summary until the term is this many days old: nobody is behind yet. */
const QUIET_DAYS = 21;
/**
 * With more of the term left than this and nothing else scheduled, more
 * events may still be added, so nobody is told they can't meet a percentage.
 */
const SETTLED_DAYS = 14;

/** "Service", "Service and Meetings", "Service, Meetings and Fundraising". */
function listed(names: string[]): string {
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Each name bold, with the words between them plain. */
function boldNames(names: string[]): TextPart[] {
  return names.flatMap((name, i): TextPart[] => {
    const before = i === 0 ? "" : i === names.length - 1 ? " and " : ", ";
    return [...(before ? [{ text: before }] : []), { text: name, bold: true }];
  });
}

/** What a notice names: the requirements they're behind on, can't meet apart. */
type Behind = { behind: string[]; cantMeet: string[] };

const namesOf = (b: Behind) => [...b.behind, ...b.cantMeet];

/**
 * "You're behind on Service.", or with an opening, "Spring 2027 ends Fri, May
 * 14, and you're behind on Service." Ones they can no longer meet get their
 * own sentence, with who can help: signing up for more wouldn't.
 */
function wording(b: Behind, opening = ""): TextPart[] {
  const behind: TextPart[] = b.behind.length
    ? [
        {
          text: opening
            ? `${opening}, and you're behind on `
            : "You're behind on ",
        },
        ...boldNames(b.behind),
      ]
    : [];
  if (b.cantMeet.length === 0) return [...behind, { text: "." }];
  const before = behind.length ? ". " : opening && `${opening}. `;
  return [
    ...behind,
    // Placeholder copy, not yet worded by the designer.
    { text: `${before}You can't meet ` },
    ...boldNames(b.cantMeet),
    { text: " this term. Ask an officer what you can do." },
  ];
}

/** The Sunday on or before a "yyyy-mm-dd" day. */
function weekStart(day: string): string {
  return addDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay());
}

/** The sweep's task: the weekly summary, and the email before the term ends. */
export function createBehindNoticesTask(): DailyTask {
  return async ({ db }) => {
    const current = await termIncludingToday(db);
    const term = current && (await getTerm(db, current.id));
    if (!term) return;
    const { timeZone, behindEmailDays } = await getChapterSettings(db);
    const day = chapterToday(timeZone);
    const weekly = day >= addDays(term.startsOn, QUIET_DAYS);
    const emailDay = day === addDays(term.endsOn, -behindEmailDays);
    if (!weekly && !emailDay) return;
    const settled = day >= addDays(term.endsOn, -SETTLED_DAYS);

    const holders = await db
      .select({ id: memberAccountTypes.memberId })
      .from(memberAccountTypes)
      .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
      .where(
        and(eq(memberAccountTypes.termId, term.id), isNull(members.removedAt)),
      );
    const memberIds = await withNotificationsOn(
      db,
      holders.map((h) => h.id),
    );

    const queued = await db.transaction(async (tx) => {
      for (const memberId of memberIds) {
        const rows = (
          await memberProgress(tx, { memberId, termId: term.id })
        ).filter(
          (r) =>
            behindOnceCounted(r) &&
            (settled || r.status !== "cant-meet" || r.attendance?.toCome !== 0),
        );
        if (rows.length === 0) continue;
        const names = (keep: (r: ProgressRow) => boolean) =>
          rows.filter(keep).map((r) => r.name);
        const behind: Behind = {
          behind: names((r) => r.status !== "cant-meet"),
          cantMeet: names((r) => r.status === "cant-meet"),
        };
        if (weekly) await sendSummary(tx, term.id, memberId, day, behind);
        if (emailDay) {
          await sendEndOfTermEmail(tx, term, memberId, behindEmailDays, behind);
        }
      }
      return queuedWorkIn(tx);
    });
    if (queued) await deliverSoon();
  };
}

async function sendSummary(
  tx: Database,
  termId: string,
  memberId: string,
  day: string,
  behind: Behind,
) {
  await sendNotification(tx, {
    key: `behind-week:${termId}:${memberId}:${weekStart(day)}`,
    memberId,
    category: "attendance",
    kind: "falling-behind",
    icon: "circle-alert",
    text: wording(behind),
    href: "/tasks",
    email: {
      subject: `You're behind on ${listed(namesOf(behind))}`.slice(
        0,
        SUBJECT_MAX,
      ),
    },
  });
}

async function sendEndOfTermEmail(
  tx: Database,
  term: { id: string; name: string; endsOn: string },
  memberId: string,
  days: number,
  behind: Behind,
) {
  await sendNotification(tx, {
    key: `behind-email:${term.id}:${memberId}`,
    memberId,
    category: "attendance",
    kind: "falling-behind",
    icon: "circle-alert",
    text: wording(behind, `${term.name} ends ${dayDate(term.endsOn)}`),
    href: "/tasks",
    email: {
      subject: `You're behind, and ${term.name} ends in ${days} days`.slice(
        0,
        SUBJECT_MAX,
      ),
    },
  });
}
