import {
  and,
  arrayContains,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  not,
  notLike,
  or,
} from "drizzle-orm";
import { z } from "zod";
import { id, LIMITS } from "../../lib/messages/shapes.ts";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { members, notificationChoices, outbox } from "../db/schema.ts";
import type { GoogleDeps } from "../google/client.ts";
import type { DailyTask } from "../jobs/handlers.ts";
import { deliverSoon, queueSideEffect, type Handler } from "../jobs/outbox.ts";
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
import { escapeHtml, sendEmails, type Email } from "./send.ts";

// The morning email about messages nobody has opened yet, for members who turned
// it on. The daily sweep asks the messages service who has some, and queues a job
// for each 40 of them. The job marks the messages as told in the service before
// it sends, so nothing is ever emailed about twice, and one that never got that
// far is left out for the next morning's.

/** The job that emails them, and the email's own kind. */
export const EMAIL_KIND = "message-unread";
const TOLD = "told-the-service";

const jobPayload = z.object({
  day: z.string(),
  members: z.array(
    z.object({ memberId: id, from: z.array(id).min(1), upTo: z.number() }),
  ),
});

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

/** Daily task: queues the emails for whoever has messages they haven't opened. */
export const queueUnreadEmails: DailyTask = async ({ db, qstash }) => {
  const service = messagesService();
  if (!service) return;
  const day = chapterToday((await getChapterSettings(db)).timeZone);
  // An earlier day's that never got through: the service still answers with the
  // same messages. One that has told it still has its emails to send.
  await db
    .delete(outbox)
    .where(
      and(
        eq(outbox.kind, EMAIL_KIND),
        notLike(outbox.key, `${EMAIL_KIND}:${day}:%`),
        not(arrayContains(outbox.doneSteps, [TOLD])),
        isNull(outbox.doneAt),
        or(isNull(outbox.claimedUntil), lt(outbox.claimedUntil, now())),
      ),
    );
  const ids = await whoChoseIt(db);
  let queued = false;
  for (let i = 0; i < ids.length; i += LIMITS.membersInACall) {
    const answer = await callMessages(service, "unread", {
      body: { memberIds: ids.slice(i, i + LIMITS.membersInACall) },
    }).catch((error: unknown) => {
      // Paused until its daily limit starts again, so it's for tomorrow.
      if (error instanceof MessagesPaused) return null;
      throw error;
    });
    if (!answer) break;
    if (answer.members.length === 0) continue;
    const payload = {
      day,
      members: answer.members.map(({ memberId, from, upTo }) => ({
        memberId,
        from,
        upTo,
      })),
    } satisfies z.input<typeof jobPayload>;
    const added = await db.transaction((tx) =>
      queueSideEffect(tx, {
        key: `${EMAIL_KIND}:${day}:${i}`,
        kind: EMAIL_KIND,
        payload,
      }),
    );
    queued ||= added;
  }
  if (queued) await deliverSoon(qstash);
};

/** The job that sends them; tests pass the fake Google's `deps`. */
export const createEmailJob =
  (google?: GoogleDeps): Handler =>
  async ({ payload, step, db, lastTry }) => {
    const { day, members: unread } = jobPayload.parse(payload);
    const service = serviceNow();
    await step(TOLD, async () => {
      await callMessages(service, "unread-emailed", {
        body: {
          members: unread.map(({ memberId, upTo }) => ({ memberId, upTo })),
        },
      });
    });
    const ids = unread.map((one) => one.memberId);
    // Turned off, or lost Messages, since it was queued.
    const may = await whoMayUse(db, { memberIds: ids });
    const wanted = await whoWants(db, [...may], EMAIL_KIND, "email");
    const people = await db
      .select({
        id: members.id,
        firstName: members.firstName,
        lastName: members.lastName,
        address: members.email,
      })
      .from(members)
      .where(and(inArray(members.id, [...wanted]), isNotNull(members.email)));
    const names = await loadNamesOrFormer(db, [
      ...new Set(unread.flatMap((one) => one.from)),
    ]);
    const app = appName(await getChapterSettings(db));
    const emails = people.map((person): Email => {
      const { from } = unread.find((one) => one.memberId === person.id)!;
      return {
        kind: EMAIL_KIND,
        to: {
          name: `${person.firstName} ${person.lastName}`,
          address: person.address!,
        },
        ...wordsOf(
          from.map((one) => names.get(one)?.name ?? "Someone"),
          app,
        ),
        unsubscribe: unsubscribeUrls(person.id, "message"),
      };
    });
    if (emails.length === 0) return;
    // One a day for each person, whatever job it comes from.
    await sendEmails(
      { db, jobKey: `${EMAIL_KIND}:${day}`, emails, lastTry },
      google,
    );
  };

/** Names in an email before it says how many more. */
const NAMED = 10;

// Placeholder copy for the body, not yet worded by the designer.
function wordsOf(
  from: readonly string[],
  app: string,
): Pick<Email, "subject" | "text" | "html"> {
  const url = appUrl("/messages");
  const read = `Read ${from.length === 1 ? "it" : "them"} in ${app}`;
  const subject =
    from.length === 1
      ? `${from[0]} sent you a message`
      : `You have messages from ${from.length} people`;
  const more = from.length - NAMED;
  const lines =
    from.length === 1
      ? [`${from[0]} sent you a message.`]
      : [
          "These people sent you messages:",
          ...from.slice(0, NAMED),
          ...(more > 0 ? [`and ${more} more`] : []),
        ];
  return {
    subject,
    text: `${lines.join("\n")}\n\n${read}: ${url}`,
    html: `<p style="margin:0 0 12px">${lines.map(escapeHtml).join("<br>")}</p><p style="margin:0 0 12px"><a href="${escapeHtml(url)}" style="color:#0969DA;text-decoration:underline">${escapeHtml(read)}</a></p>`,
  };
}
