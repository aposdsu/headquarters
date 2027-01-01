import { memberName } from "../members/name.ts";
import { and, asc, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { subDays } from "date-fns";
import { z } from "zod";
import { id, LIMITS } from "../../lib/messages/shapes.ts";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { emailSends, members, notificationChoices } from "../db/schema.ts";
import type { GoogleDeps } from "../google/client.ts";
import type { DailyTask } from "../jobs/handlers.ts";
import {
  deliverSoon,
  queueSideEffects,
  Waiting,
  type Handler,
} from "../jobs/outbox.ts";
import { appUrl } from "../jobs/qstash.ts";
import { loadNamesOrFormer } from "../members/name.ts";
import { whoMayUse } from "../messages/access.ts";
import { serviceNow } from "../messages/jobs.ts";
import {
  callMessages,
  MessagesPaused,
  messagesService,
} from "../messages/service.ts";
import { whoWants } from "../notifications/preferences.ts";
import { unsubscribeUrls } from "../notifications/unsubscribe.ts";
import { emailLimit, isHolding } from "./limit.ts";
import { escapeHtml, sendEmails, type Email } from "./send.ts";
import { sendingState } from "./state.ts";

// The morning email about messages nobody has opened yet, for members who turned
// it on. The daily sweep queues a job for each 40 of them, and the job asks the
// messages service who has some when it's about to send, so an email that had to
// wait is never about messages opened since. One that couldn't go all day is
// dropped, because the next morning's says it all.

/** The job that emails them, and the email's own kind. */
export const EMAIL_KIND = "message-unread";

const jobPayload = z.object({ day: z.string(), memberIds: z.array(id).min(1) });

/** Everyone in the chapter who has the email on and can use Messages. */
async function whoChoseIt(db: Database): Promise<string[]> {
  // Off to start, so only those who chose it have a row.
  const chose = await db
    .select({ id: notificationChoices.memberId })
    .from(notificationChoices)
    .where(
      and(
        eq(notificationChoices.kind, "message"),
        eq(notificationChoices.channel, "email"),
        eq(notificationChoices.enabled, true),
      ),
    )
    .orderBy(asc(notificationChoices.memberId));
  const may = await whoMayUse(db, { memberIds: chose.map((c) => c.id) });
  return chose.flatMap((c) => (may.has(c.id) ? [c.id] : []));
}

/** Daily task: queues the emails to whoever has messages they haven't opened. */
export const queueUnreadEmails: DailyTask = async ({ db, qstash }) => {
  if (!messagesService()) return;
  const day = chapterToday((await getChapterSettings(db)).timeZone);
  const ids = await whoChoseIt(db);
  const jobs: Parameters<typeof queueSideEffects>[1] = [];
  for (let i = 0; i < ids.length; i += LIMITS.membersInACall)
    jobs.push({
      key: `${EMAIL_KIND}:${day}:${i}`,
      kind: EMAIL_KIND,
      payload: {
        day,
        memberIds: ids.slice(i, i + LIMITS.membersInACall),
      } satisfies z.input<typeof jobPayload>,
    });
  const queued = await db.transaction((tx) => queueSideEffects(tx, jobs));
  if (queued > 0) await deliverSoon(qstash);
};

/** How long the service can go without hearing of an email that was sent. */
const REMEMBERED_DAYS = 30;

/** The last of these emails each address got: when, and from which job. */
async function lastSent(db: Database, addresses: string[]) {
  const rows = await db
    .selectDistinctOn([emailSends.address], {
      address: emailSends.address,
      jobKey: emailSends.jobKey,
      at: emailSends.sentAt,
    })
    .from(emailSends)
    .where(
      and(
        eq(emailSends.kind, EMAIL_KIND),
        gte(emailSends.sentAt, subDays(now(), REMEMBERED_DAYS)),
        inArray(emailSends.address, addresses),
      ),
    )
    .orderBy(emailSends.address, desc(emailSends.sentAt));
  return new Map(rows.map((row) => [row.address, row]));
}

/** The job that sends them; tests pass the fake Google's `deps`. */
export const createEmailJob =
  (google?: GoogleDeps): Handler =>
  async ({ payload, db, lastTry }) => {
    const { day, memberIds } = jobPayload.parse(payload);
    const settings = await getChapterSettings(db);
    // Left from an earlier day, whose sweep has queued a job of its own since.
    if (day !== chapterToday(settings.timeZone)) return;
    // Before asking the service, which every delivery would do again meanwhile.
    const limit = await emailLimit(db);
    if (
      (limit && isHolding(limit)) ||
      (await sendingState(db, google?.env)) === "stopped"
    )
      throw new Waiting("The app can't send email now.");
    const service = serviceNow();
    // Turned off, or lost Messages, since it was queued.
    const may = await whoMayUse(db, { memberIds });
    const wanted = await whoWants(db, [...may], EMAIL_KIND, "email");
    const people = (
      await db
        .select({
          id: members.id,
          firstName: members.firstName,
          preferredFirstName: members.preferredFirstName,
          lastName: members.lastName,
          email: members.email,
        })
        .from(members)
        .where(and(inArray(members.id, [...wanted]), isNotNull(members.email)))
    ).map((person) => ({ ...person, address: person.email!.toLowerCase() }));
    if (people.length === 0) return;

    // One a day for each person, whatever job it comes from.
    const jobKey = `${EMAIL_KIND}:${day}`;
    /** Tells the service what these people have been emailed about. */
    const tell = async (told: { memberId: string; upTo: number }[]) => {
      if (told.length > 0)
        await callMessages(service, "unread-emailed", {
          body: { members: told },
        });
    };
    try {
      const sent = await lastSent(
        db,
        people.map((one) => one.address),
      );
      // Sent before, by HQ's own record. The service hears of it again, or a
      // call that never reached it would have them emailed about the same twice.
      await tell(
        people.flatMap(({ id: memberId, address }) => {
          const last = sent.get(address);
          return last ? [{ memberId, upTo: last.at!.getTime() }] : [];
        }),
      );
      const left = people.filter(
        (one) => sent.get(one.address)?.jobKey !== jobKey,
      );
      if (left.length === 0) return;
      const { members: unread } = await callMessages(service, "unread", {
        body: { memberIds: left.map((one) => one.id) },
      });
      if (unread.length === 0) return;
      const names = await loadNamesOrFormer(db, [
        ...new Set(unread.flatMap((one) => one.from)),
      ]);
      const emails = unread.map(({ memberId, from }): Email => {
        const person = left.find((one) => one.id === memberId)!;
        return {
          kind: EMAIL_KIND,
          to: {
            name: memberName(person),
            address: person.address,
          },
          ...wordsOf(
            from.map((one) => names.get(one)?.name ?? "Someone"),
            appName(settings),
          ),
          unsubscribe: unsubscribeUrls(memberId, "message"),
        };
      });
      let failed: unknown;
      try {
        await sendEmails({ db, jobKey, emails, lastTry }, google);
      } catch (error) {
        failed = error;
      }
      // Also when some of them couldn't go, which the next try asks about again.
      const reached = await lastSent(
        db,
        left.map((one) => one.address),
      );
      const told = tell(
        unread.flatMap(({ memberId, upTo }) => {
          const { address } = left.find((one) => one.id === memberId)!;
          return reached.get(address)?.jobKey === jobKey
            ? [{ memberId, upTo }]
            : [];
        }),
      );
      if (!failed) return await told;
      await told.catch(() => {});
      throw failed;
    } catch (error) {
      // Paused until its daily limit starts again, so the rest is for tomorrow.
      if (error instanceof MessagesPaused) return;
      throw error;
    }
  };

/** Names in an email before it says how many more. */
const NAMED = 10;

/** Who wrote and never what, or in which chat. */
export function wordsOf(
  from: readonly string[],
  app: string,
): Pick<Email, "subject" | "text" | "html" | "action"> {
  const url = appUrl("/messages");
  const one = from.length === 1;
  const subject = one
    ? `${from[0]} sent you a message`
    : `You have messages from ${from.length} people`;
  const more = from.length - NAMED;
  const lines = one
    ? [`${from[0]} wrote to you, and you haven't opened it yet.`]
    : [
        "These people wrote to you, and you haven't opened it yet:",
        ...from.slice(0, NAMED),
        ...(more > 0 ? [`and ${more} more`] : []),
      ];
  const open = `Open in ${app}`;
  return {
    subject,
    text: `${lines.join("\n")}\n\n${open}: ${url}`,
    html: one
      ? `<p>${escapeHtml(lines[0]!)}</p>`
      : `<p>${escapeHtml(lines[0]!)}</p><ul>${lines
          .slice(1)
          .map((line) => `<li>${escapeHtml(line)}</li>`)
          .join("")}</ul>`,
    action: { label: open, url },
  };
}
