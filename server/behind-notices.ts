import { and, eq, isNull } from "drizzle-orm";
import { daysBetween } from "../lib/repeat.ts";
import { requirementsStarted } from "../lib/requirements-start.ts";
import { behindEmailDay } from "../lib/behind-email.ts";
import { addDays, dayDate } from "../lib/term-dates.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart, chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { memberAccountTypes, members } from "./db/schema.ts";
import { deliverSoon, queuedWorkIn } from "./jobs/outbox.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import type { About, Words } from "./notifications/late.ts";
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
/** No summary until requirements started this many days ago. */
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

const CANT_MEET = "You can't meet ";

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
    { text: `${before}${CANT_MEET}` },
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
    if (!requirementsStarted(term, day)) return;
    const weekly = day >= addDays(term.requirementsStartOn, QUIET_DAYS);
    const emailDay = day === behindEmailDay(term.endsOn, behindEmailDays);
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
          await sendEndOfTermEmail(tx, term, memberId, timeZone, behind);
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
      // About what they can still do something about, when there is any.
      subject: (behind.behind.length
        ? `You're behind on ${listed(behind.behind)}`
        : `${CANT_MEET}${listed(behind.cantMeet)} this term`
      ).slice(0, SUBJECT_MAX),
    },
  });
}

type TermEnd = { name: string; endsOn: string };

/**
 * The email's subject today, or null once the term has ended: that they're
 * behind, or when that's all there is, which requirements they can't meet.
 */
function termEndSubject(
  term: TermEnd,
  timeZone: string,
  onlyCantMeet: string[],
) {
  const today = chapterToday(timeZone);
  const days = daysBetween(today, term.endsOn);
  if (days < 0) return null;
  const when =
    days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  return {
    subject:
      `${onlyCantMeet.length ? `${CANT_MEET}${listed(onlyCantMeet)}` : "You're behind"}, and ${term.name} ends ${when}`.slice(
        0,
        SUBJECT_MAX,
      ),
    trueUntil: chapterDayStart(today, timeZone, 1),
  };
}

/**
 * The email before the term ends, sent on a later day than it was made: the
 * same sentence, which gives the date, under a subject that counts again.
 */
export async function termEndWordsNow(
  db: Database,
  { key, text }: About,
): Promise<Words | null> {
  // The term it was made for: the next one may have started since.
  const termId = key.split(":")[1];
  const term = termId && (await getTerm(db, termId));
  // Its sentence starts with what they can't meet only when that's all it says.
  const onlyCantMeet = text[0]?.text.endsWith(CANT_MEET)
    ? text.filter((part) => part.bold).map((part) => part.text)
    : [];
  const email =
    term &&
    termEndSubject(term, (await getChapterSettings(db)).timeZone, onlyCantMeet);
  return email ? { text, ...email } : null;
}

async function sendEndOfTermEmail(
  tx: Database,
  term: TermEnd & { id: string },
  memberId: string,
  timeZone: string,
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
    email:
      termEndSubject(
        term,
        timeZone,
        behind.behind.length ? [] : behind.cantMeet,
      ) ?? undefined,
  });
}
