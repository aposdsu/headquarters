import { TZDate } from "@date-fns/tz";
import { and, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { deviceName } from "../../lib/device.ts";
import { isLive } from "../../lib/posthog.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { accounts, auditLog, members } from "../db/schema.ts";
import { fileBugIssue } from "../github.ts";
import { logError } from "../log.ts";
import { defineAction, defineRead, InvalidInput } from "./define.ts";

// "Report a bug": a member's words filed as a public GitHub issue. The audit
// log counts each member's reports, so no table of its own is needed.

const DAILY_LIMIT = 5;
export const LIMIT_MESSAGE =
  "You've sent 5 reports today. You can send more tomorrow.";
export const FAILED_MESSAGE =
  "Your report didn't go through. Your text is still here. Try again in a few minutes.";

/** The member's reports since midnight in the chapter's time zone. */
async function reportsToday(db: Database, memberId: string) {
  const { timeZone } = await getChapterSettings(db);
  const [year, month, day] = chapterToday(timeZone).split("-").map(Number);
  const midnight = new TZDate(year, month - 1, day, timeZone);
  return db
    .select({ key: auditLog.recordId })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.actorMemberId, memberId),
        eq(auditLog.action, "bugs.report"),
        gte(auditLog.at, new Date(midnight.getTime())),
      ),
    );
}

/** Whether a recording of this member's visit exists to link to. */
async function isRecorded(db: Database, memberId: string) {
  if (!isLive(process.env)) return false;
  const [row] = await db
    .select({ recordVisits: accounts.recordVisits })
    .from(members)
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(eq(members.id, memberId));
  return row?.recordVisits ?? false;
}

export const bugReportStatus = defineRead({
  input: z.object({}),
  permission: "any-member",
  feature: "bug-reports",
  run: async ({ db, actor }) => ({
    limitReached:
      (await reportsToday(db, actor.memberId)).length >= DAILY_LIMIT,
    // Nothing is recorded on a live site with no PostHog key.
    recording:
      !!process.env.NEXT_PUBLIC_POSTHOG_KEY &&
      (await isRecorded(db, actor.memberId)),
  }),
});

/** The recording's address if it's PostHog's own, or nothing. */
function recordingLink(value: string | undefined): string | null {
  const url = value ? URL.parse(value) : null;
  return url?.protocol === "https:" && url.hostname.endsWith(".posthog.com")
    ? url.href
    : null;
}

/**
 * The page's full address without its query string. Ids in the path are blanked,
 * so a report from a member's own profile doesn't name them.
 */
function pageAddress(path: string): string {
  const url = new URL(path, process.env.BETTER_AUTH_URL);
  return (
    url.origin +
    url.pathname.replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      ":id",
    )
  );
}

/**
 * The member's words go in a code block, so nothing in them notifies anyone or
 * renders as a link on the public issue.
 */
function codeBlock(text: string): string {
  const longest = Math.max(
    2,
    ...(text.match(/`+/g) ?? []).map((t) => t.length),
  );
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

export const reportBug = defineAction({
  name: "bugs.report",
  input: z.object({
    // One per written report, so a resent form files one issue.
    key: z.uuid(),
    description: z
      .string()
      .trim()
      .min(1, "Describe what went wrong before sending.")
      .max(2000, "Shorten it to 2,000 characters."),
    path: z
      .string()
      .max(2000)
      .regex(/^\/(?!\/)/),
    userAgent: z.string().max(1000),
    recordingUrl: z.string().max(2000).optional(),
  }),
  permission: "any-member",
  feature: "bug-reports",
  run: async ({ tx, actor, input }) => {
    // One report per member at a time, or two at once could both be the fifth.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`bug-report:${actor.memberId}`}))`,
    );
    const today = await reportsToday(tx, actor.memberId);
    const [sent] = await tx
      .select({ name: auditLog.recordName })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "bugs.report"),
          eq(auditLog.recordId, input.key),
          eq(auditLog.actorMemberId, actor.memberId),
        ),
      );
    if (sent) return { url: sent.name, repeat: true };
    if (today.length >= DAILY_LIMIT) throw new InvalidInput("", LIMIT_MESSAGE);

    const recording = (await isRecorded(tx, actor.memberId))
      ? recordingLink(input.recordingUrl)
      : null;
    const body = [
      codeBlock(input.description),
      "",
      `- Page: ${pageAddress(input.path)}`,
      `- Device: ${deviceName(input.userAgent)}`,
      ...(recording ? [`- Recording: ${recording}`] : []),
    ].join("\n");
    // ponytail: if GitHub files the issue but its answer is lost, sending again
    // files a second one. Look the key up on GitHub first if that ever happens.
    try {
      const firstLine = input.description.split("\n")[0].slice(0, 70);
      const issue = await fileBugIssue({
        title: `Bug report: ${firstLine}`,
        body,
      });
      return { url: issue.url, repeat: false };
    } catch (error) {
      logError("Filing a bug report failed", error);
      throw new InvalidInput("", FAILED_MESSAGE);
    }
  },
  // The issue's address is the record's name, for a resent form to link to.
  audit: (input, result) =>
    result.repeat
      ? null
      : {
          summary: "Reported a bug",
          recordType: "bug report",
          recordId: input.key,
          recordName: result.url,
        },
});
