import { addMinutes } from "date-fns";
import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { mailboxReads, members, outbox, rateLimits } from "../db/schema.ts";
import { createErrorClient } from "../errors.ts";
import {
  GoogleBadResponse,
  GoogleConnectionBroken,
  GoogleDailyLimit,
  GoogleNeedsPermission,
  GoogleRequestFailed,
  GoogleUnavailable,
  googleRequest,
  type GoogleDeps,
} from "../google/client.ts";
import { googleUrl } from "../google/urls.ts";
import { INVITATION_HEADER, markNotDelivered } from "../invitations.ts";
import type { DailyTask } from "../jobs/handlers.ts";
import { Waiting, type Handler } from "../jobs/outbox.ts";
import { getQStash } from "../jobs/qstash.ts";
import { scheduleJob } from "../jobs/schedule.ts";
import { slotFor } from "../jobs/slots.ts";
import { whyNotGoogles, type LeftOut } from "./notice-source.ts";
import {
  LONGEST_REPORT,
  readNotice,
  reportParts,
  returnedMessageId,
  type Notice,
  type Part,
} from "./notices.ts";

// Reading delivery failures back. Gmail
// puts a failure notice from "Mail Delivery Subsystem" in the sending
// account's inbox, or its spam. HQ reads the new ones with the read-only
// permission and marks the email of a member whose address is no good as
// bouncing; sendEmails then skips it, but for emails they asked for, until an
// officer saves a corrected address (changeMemberEmail) or says it works
// (markEmailWorking).

const MESSAGES_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages";

// Where the first read starts, before there is a last read to continue from.
const FIRST_READ_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

const ListAnswer = z.object({
  messages: z.array(z.object({ id: z.string() })).optional(),
  nextPageToken: z.string().optional(),
});

const PartSchema: z.ZodType<Part> = z.lazy(() =>
  z.object({
    mimeType: z.string().optional(),
    headers: z
      .array(z.object({ name: z.string(), value: z.string() }))
      .optional(),
    body: z
      .object({
        size: z.number().optional(),
        data: z.string().optional(),
        attachmentId: z.string().optional(),
      })
      .optional(),
    parts: z.array(PartSchema).optional(),
  }),
);

const MessageAnswer = z.object({
  payload: PartSchema,
  /** When it arrived, in milliseconds. */
  internalDate: z
    .string()
    .regex(/^\d{1,15}$/)
    .optional(),
});
const AttachmentAnswer = z.object({ data: z.string() });

/** Whether Gmail has reported that this member's address is no good since it was last saved. */
export async function isEmailBouncing(
  db: Database,
  memberId: string,
): Promise<boolean> {
  const [member] = await db
    .select({ bouncedAt: members.emailBouncedAt })
    .from(members)
    .where(eq(members.id, memberId));
  return member?.bouncedAt != null;
}

// How much one read takes. The rest waits for the next, which it books, so
// however many notices come, no delivery or sweep is held up by them. Gmail
// allows an account 6,000 units a minute: HQ sends at 4,500, and a notice is up
// to 125, with finding the email it's about in Sent. A full read during a burst
// of email can go over, and Gmail's refusal is then waited out and tried again.
const MOST_NOTICES = 17;
const LONGEST_READ_MS = 60 * 1000;
const MOST_PAGES = 10;

/** A notice about an email comes within days, so an older one isn't about ours. */
const ABOUT_OURS_MS = 8 * 24 * 60 * 60 * 1000;

/** More marked at once than this is worth someone's look. */
const FEW = 5;

/**
 * Reads the failure notices that arrived in the sending account's mailbox
 * since the last read, spam included, oldest first, and marks the email of each
 * member whose address they say is no good as bouncing. Someone whose inbox is
 * full, whose server blocked an email or who Gmail is still trying isn't
 * marked, and neither is an address HQ hasn't emailed lately. Only Google's own
 * notices count, about an email HQ sent. The others, and failures of the other
 * kinds, are reported as counts. Read-only: HQ never changes the mailbox.
 */
export async function readBounces(
  db: Database,
  deps?: GoogleDeps,
): Promise<void> {
  const startedAt = now();
  const [last] = await db
    .select()
    .from(mailboxReads)
    .where(eq(mailboxReads.account, "sending"));
  const after = Math.floor(
    (last?.readUntil.getTime() ??
      startedAt.getTime() - FIRST_READ_LOOKBACK_MS) / 1000,
  );

  const ask = <T>(path: string, schema: z.ZodType<T>) =>
    googleRequest(
      {
        db,
        account: "sending",
        url: googleUrl(`${MESSAGES_URL}${path}`, deps?.env),
        schema,
      },
      deps,
    );
  const listed = await listNotices(ask, after);
  // The last read can have stopped part-way through a second.
  const skipped = Math.min(await readAlready(db, after), listed.ids.length);
  const ids = listed.ids.slice(skipped);
  if (listed.tooMany) {
    (deps?.errors ?? createErrorClient(process.env)).captureException(
      new Error(
        `More than ${listed.ids.length} delivery failure notices are waiting. The app skips the oldest.`,
      ),
      { properties: { check: "bounces" } },
    );
  }

  const seen: Seen = {
    badAddresses: new Map(),
    otherReasons: new Map(),
    invitations: [],
    unread: 0,
    notTrusted: new Map(),
  };
  // The second the last one came in, and how many from it have been read.
  let second = after + 1;
  let fromSecond = skipped;
  const count = (at: Date | null) => {
    if (at && inSeconds(at) !== second) {
      second = inSeconds(at);
      fromSecond = 0;
    }
    fromSecond++;
  };
  // Gmail's search goes by the second, so the next read lists this one again
  // and passes over the ones already read. Google doesn't say whether a search
  // after a second includes it. Where the next one starts at the same second as
  // this did, everything read so far is passed over, so it always gets further.
  const stopHere = async (done: number) => {
    const from = Math.max(second - 1, after);
    await saveRead(db, deps, seen, new Date(from * 1000));
    await noteReadAlready(
      db,
      from,
      from === after ? skipped + done : fromSecond,
    );
  };
  const began = now().getTime();

  let done = 0;
  for (const id of ids.slice(0, MOST_NOTICES)) {
    if (now().getTime() - began >= LONGEST_READ_MS) break;
    try {
      const { notice, leftOut, sentAt, at, invitation } = await readTwice(
        ask,
        id,
      );
      if (leftOut) {
        const before = seen.notTrusted.get(leftOut) ?? 0;
        seen.notTrusted.set(leftOut, before + 1);
      } else {
        note(seen, notice, sentAt);
        if (invitation && notice.notDelivered.length > 0) {
          seen.invitations.push({ mark: invitation, sentAt });
        }
      }
      count(at);
    } catch (error) {
      if (await isAboutGoogle(ask, error)) {
        // What was read so far counts, and the rest is read another time.
        if (done > 0) await stopHere(done);
        throw error;
      }
      // Its own fault, whatever it is: it isn't read again.
      seen.unread++;
      count(await arrivedAt(ask, id));
    }
    done++;
  }

  if (done === ids.length && !listed.tooMany) {
    return saveRead(db, deps, seen, startedAt);
  }
  await stopHere(done);
  await bookBounceCheck(db, addMinutes(now(), 1));
}

function note(seen: Seen, notice: Notice, sentAt: Date) {
  for (const a of notice.badAddresses) {
    const before = seen.badAddresses.get(a);
    if (!before || before < sentAt) seen.badAddresses.set(a, sentAt);
  }
  for (const code of notice.otherReasons) {
    seen.otherReasons.set(code, (seen.otherReasons.get(code) ?? 0) + 1);
  }
  if (!notice.understood) seen.unread++;
}

const READ_ALREADY = "bounces-read";

/** How many of the oldest notices after `after` the last read had got to. */
async function readAlready(db: Database, after: number): Promise<number> {
  const [row] = await db
    .select({ count: rateLimits.count, from: rateLimits.lastRequest })
    .from(rateLimits)
    .where(eq(rateLimits.key, READ_ALREADY));
  return row && row.from === after * 1000 ? row.count : 0;
}

async function noteReadAlready(db: Database, from: number, count: number) {
  const values = { count, lastRequest: from * 1000 };
  await db
    .insert(rateLimits)
    .values({ id: crypto.randomUUID(), key: READ_ALREADY, ...values })
    .onConflictDoUpdate({ target: rateLimits.key, set: values });
}

const inSeconds = (time: Date) => Math.floor(time.getTime() / 1000);

type Ask = <T>(path: string, schema: z.ZodType<T>) => Promise<T>;

/** The notices that came since then, oldest first. Gmail lists the newest first. */
async function listNotices(ask: Ask, after: number) {
  const ids: string[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const query = new URLSearchParams({
      q: `from:mailer-daemon after:${after}`,
      includeSpamTrash: "true",
      maxResults: "500",
      ...(pageToken ? { pageToken } : {}),
    });
    const page = await ask(`?${query}`, ListAnswer);
    ids.push(...(page.messages ?? []).map((m) => m.id));
    pageToken = page.nextPageToken;
  } while (pageToken && ++pages < MOST_PAGES);
  return { ids: ids.reverse(), tooMany: pageToken !== undefined };
}

/** When a notice arrived, asked for alone, or null when even that fails. */
async function arrivedAt(ask: Ask, id: string): Promise<Date | null> {
  try {
    const { internalDate } = await ask(
      `/${encodeURIComponent(id)}?format=minimal`,
      MessageAnswer.pick({ internalDate: true }),
    );
    return internalDate ? new Date(Number(internalDate)) : null;
  } catch {
    return null;
  }
}

/** Reads one, and once more when Google failed for a moment and is back. */
async function readTwice(ask: Ask, id: string) {
  try {
    return await readOne(ask, id);
  } catch (error) {
    const isItself =
      error instanceof GoogleBadResponse ||
      error instanceof GoogleRequestFailed;
    if (isItself || (await isAboutGoogle(ask, error))) throw error;
    return readOne(ask, id);
  }
}

async function readOne(ask: Ask, id: string) {
  const path = `/${encodeURIComponent(id)}`;
  const { payload, internalDate } = await ask(
    `${path}?format=full`,
    MessageAnswer,
  );
  // Gmail can keep a part's text apart from the message. A notice has one
  // report.
  for (const { body } of reportParts(payload).slice(0, 2)) {
    if (!body?.attachmentId || body.data) continue;
    // Longer than HQ reads, so it isn't fetched.
    if ((body.size ?? 0) > LONGEST_REPORT) continue;
    const { data } = await ask(
      `${path}/attachments/${encodeURIComponent(body.attachmentId)}`,
      AttachmentAnswer,
    );
    body.data = data;
  }
  const at = internalDate ? new Date(Number(internalDate)) : null;
  const notice = readNotice(payload);
  const read = {
    notice,
    at,
    sentAt: new Date(0),
    leftOut: null,
    invitation: null as string | null,
  };
  const leftOut = whyNotGoogles(payload);
  if (leftOut) return { ...read, leftOut };
  if (notice.badAddresses.length === 0) {
    if (notice.notDelivered.length === 0) return read;
    // Counted all the same when it can't be matched to an email of HQ's.
    const about = await emailSent(ask, payload, notice.notDelivered);
    return "leftOut" in about ? read : { ...read, ...about };
  }
  // Nobody is marked without this.
  return { ...read, ...(await emailSent(ask, payload, notice.badAddresses)) };
}

const SentAnswer = MessageAnswer.extend({
  labelIds: z.array(z.string()).optional(),
});

/** When HQ sent the email a notice is about, and which invitation it was, from its copy in Sent. */
async function emailSent(
  ask: Ask,
  payload: Part,
  failed: string[],
): Promise<{ sentAt: Date; invitation: string | null } | { leftOut: LeftOut }> {
  const messageId = returnedMessageId(payload);
  if (!messageId) return { leftOut: "no-message-id" };
  const query = new URLSearchParams({
    q: `rfc822msgid:${messageId} in:sent`,
    maxResults: "1",
  });
  const found = (await ask(`?${query}`, ListAnswer)).messages?.[0];
  if (!found) return { leftOut: "not-sent-by-hq" };
  const sent = await ask(
    `/${encodeURIComponent(found.id)}?format=metadata`,
    SentAnswer,
  );
  const header = (name: string) =>
    sent.payload.headers?.find((h) => h.name.toLowerCase() === name)?.value;
  const to = header("to");
  // Each email goes to one person: "Pat Lee <pat@example.org>".
  const address = (/<([^<>]+)>\s*$/.exec(to ?? "")?.[1] ?? to)
    ?.trim()
    .toLowerCase();
  if (
    !sent.labelIds?.includes("SENT") ||
    !sent.internalDate ||
    header("message-id")?.trim() !== `<${messageId}>` ||
    failed.some((a) => a !== address)
  ) {
    return { leftOut: "not-sent-by-hq" };
  }
  return {
    sentAt: new Date(Number(sent.internalDate)),
    invitation: header(INVITATION_HEADER.toLowerCase())?.trim() ?? null,
  };
}

/**
 * Whether reading a notice failed because of Google or HQ's account, which
 * would fail the next one too. A notice that's slow or breaks on its own looks
 * the same, so Google is asked something small to tell them apart.
 */
async function isAboutGoogle(ask: Ask, error: unknown): Promise<boolean> {
  // The account needs connecting, or lacks a permission.
  if (error instanceof Waiting || error instanceof GoogleDailyLimit) {
    return true;
  }
  if (error instanceof GoogleBadResponse) return false;
  // Refused or too fast. What's asked below costs less, so it could still pass.
  if (
    (error instanceof GoogleUnavailable ||
      error instanceof GoogleRequestFailed) &&
    (error.status === 429 || error.status === 403)
  ) {
    return true;
  }
  try {
    await ask("?maxResults=1", ListAnswer);
    return false;
  } catch {
    return true;
  }
}

type Seen = {
  /** Each address, with when HQ sent the latest email that failed. */
  badAddresses: Map<string, Date>;
  /** How many people failed with each code that isn't a bad address. */
  otherReasons: Map<string, number>;
  /** The invitations whose email didn't arrive, for such a reason. */
  invitations: { mark: string; sentAt: Date }[];
  unread: number;
  /** How many weren't Google's, or about an email HQ sent, by why. */
  notTrusted: Map<LeftOut, number>;
};

/** "40 with 5.7.1, 1 with 4.2.2", the most first. */
const byCode = (counts: Map<string, number>) =>
  [...counts]
    .sort(([, a], [, b]) => b - a)
    .slice(0, 20)
    .map(([code, n]) => `${n} with ${code}`)
    .join(", ");

/** Marks and reports what was read, and starts the next read after it. */
async function saveRead(
  db: Database,
  deps: GoogleDeps | undefined,
  { badAddresses, otherReasons, invitations, unread, notTrusted }: Seen,
  until: Date,
): Promise<void> {
  const marked = await markBouncing(db, badAddresses);
  for (const invitation of invitations) await markNotDelivered(db, invitation);
  // Only after everything is marked, so a read that fails is repeated.
  await db
    .insert(mailboxReads)
    .values({ account: "sending", readUntil: until })
    .onConflictDoUpdate({
      target: mailboxReads.account,
      set: { readUntil: until },
    });

  const errors = deps?.errors ?? createErrorClient(process.env);
  // Counts only, never who.
  const report = (what: string, properties: Record<string, string>) =>
    errors.captureException(new Error(what), {
      properties: { check: "bounces", ...properties },
    });
  if (unread > 0) {
    report(
      "Delivery failure notices gave no reason the app can read. Open them in the sending account's mailbox.",
      { notices: String(unread) },
    );
  }
  if (notTrusted.size > 0) {
    report(
      "The app left out delivery failure notices that it couldn't confirm were Google's, about an email it sent. Open them in the sending account's mailbox.",
      {
        notTrusted: String([...notTrusted.values()].reduce((a, b) => a + b)),
        why: byCode(notTrusted),
      },
    );
  }
  if (otherReasons.size > 0) {
    report("Emails didn't arrive, for reasons other than their address.", {
      reasons: byCode(otherReasons),
    });
  }
  if (marked > FEW) {
    report("One read of failure notices marked many emails as bouncing.", {
      marked: String(marked),
    });
  }
}

/**
 * Marks these members' emails, and answers how many weren't marked before. An
 * address an officer has said works is marked again only for an email sent
 * after that.
 */
async function markBouncing(
  db: Database,
  badAddresses: Seen["badAddresses"],
): Promise<number> {
  const since = new Date(now().getTime() - ABOUT_OURS_MS);
  const addresses = [...badAddresses]
    .filter(([, sentAt]) => sentAt >= since)
    .map(([address]) => address);
  if (addresses.length === 0) return 0;
  return db.transaction(async (tx) => {
    const found = await tx
      .select({
        id: members.id,
        address: sql<string>`lower(${members.email})`,
        workingSince: members.emailWorkingSince,
      })
      .from(members)
      .where(
        and(
          // The day it first bounced stays: an email someone asks for can
          // bounce again.
          isNull(members.emailBouncedAt),
          inArray(sql`lower(${members.email})`, addresses),
        ),
      )
      .orderBy(members.id)
      // Held, so an officer who says it works meanwhile has the last word.
      .for("update");
    // Whole seconds: an email can go out in the second its address was saved.
    const bouncing = found.filter(
      ({ address, workingSince }) =>
        !workingSince ||
        inSeconds(badAddresses.get(address)!) >= inSeconds(workingSince),
    );
    if (bouncing.length === 0) return 0;
    await tx
      .update(members)
      .set({ emailBouncedAt: now() })
      .where(
        inArray(
          members.id,
          bouncing.map((m) => m.id),
        ),
      );
    return bouncing.length;
  });
}

const BOUNCE_CHECK_KIND = "bounce-check";

/**
 * Books a read at the first slot at or after then. One check reads every
 * notice that has come, so everything booked for a slot shares it.
 */
export const bookBounceCheck = (db: Database, due: Date): Promise<void> =>
  scheduleJob(db, getQStash(), {
    key: `${BOUNCE_CHECK_KIND}:${slotFor("deadline", due).toISOString()}`,
    kind: BOUNCE_CHECK_KIND,
    payload: {},
    timing: "deadline",
    due,
  });

/** The outbox kind a batch's 30-minute check runs as. */
export function createBounceCheckHandler(deps?: GoogleDeps): Handler {
  return async ({ db }) => readBounces(db, deps);
}

/** The daily sweep's read, which catches notices that arrive late. */
export function createBounceCheckTask(deps?: GoogleDeps): DailyTask {
  return async ({ db }) => {
    try {
      await readBounces(db, deps);
      // The sweep leaves a check that kept failing to this read, which has now
      // done its work.
      await db
        .update(outbox)
        .set({ doneAt: now() })
        .where(
          and(
            eq(outbox.kind, BOUNCE_CHECK_KIND),
            isNull(outbox.doneAt),
            // Not one that's running now. A run that broke off leaves its time.
            or(isNull(outbox.claimedUntil), lte(outbox.claimedUntil, now())),
          ),
        );
    } catch (error) {
      // No sending account is connected (yet), or it can't read its mailbox:
      // there's nothing to read, and a failing task would make QStash repeat
      // the whole sweep every time.
      if (
        !(error instanceof GoogleConnectionBroken) &&
        !(error instanceof GoogleNeedsPermission)
      ) {
        throw error;
      }
    }
  };
}
