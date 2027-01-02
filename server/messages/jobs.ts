import { and, eq, inArray, sql } from "drizzle-orm";
import { LIMITS } from "../../lib/messages/shapes.ts";
import { posthogForService } from "../../lib/posthog.ts";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  messagesMemberVersion,
  outbox,
  pushSubscriptions,
} from "../db/schema.ts";
import {
  stopIfOutOfTime,
  Waiting,
  type Handler,
  type Step,
} from "../jobs/outbox.ts";
import { resendChats } from "./chats.ts";
import {
  accessPayload,
  chatPayload,
  memberPayload,
  reportGonePayload,
  resendPayload,
  TRY_MS,
} from "./queue.ts";
import { signInOrigin } from "./origin.ts";
import { callMessages, messagesService } from "./service.ts";
import { GB, messagesSpace } from "./space.ts";
import { loadChatState, loadMemberState, raiseChatVersion } from "./state.ts";

// The jobs that tell the messages service what changed in HQ. Any of them can
// run late, twice or in the wrong order: each sends the newest state with a
// number that only goes up, and the service keeps the highest.

/** The service, for a job that can't do anything without it. */
export function serviceNow() {
  const service = messagesService();
  // Kept for when it's back, without counting as a failure.
  if (!service)
    throw new Waiting("This copy of the app has no messages service.");
  return service;
}

/** The next number for something HQ tells the service that no chat's version counts. */
async function nextVersion(db: Database): Promise<number> {
  const { rows } = (await db.execute(
    sql`select nextval(${messagesMemberVersion.seqName!}::regclass) as next`,
  )) as unknown as { rows: { next: string | number }[] };
  return Number(rows[0]!.next);
}

/**
 * Moves the numbers past one the service holds, as they are after HQ's
 * database went back to an earlier day. They may already be past it, because
 * one sequence counts for every member and the settings; the caller sends
 * again either way, since its own state was ignored.
 */
async function passVersion(db: Database, held: number): Promise<void> {
  const seq = messagesMemberVersion.seqName!;
  await db.execute(
    sql`select setval(${seq}::regclass, ${held}::bigint) as set
      where ${held}::bigint > coalesce(pg_sequence_last_value(${seq}::regclass), 0)`,
  );
}

/** A newer state of HQ's own can put the service ahead, but not again and again. */
const TRIES = 3;

/** Sends a chat's state as it is now. */
export async function sendChat(
  db: Database,
  payload: unknown,
  { timeoutMs }: { timeoutMs?: number } = {},
) {
  const { chatId, lines } = chatPayload.parse(payload);
  const service = serviceNow();
  for (let i = 0; i < TRIES; i += 1) {
    const state = await loadChatState(db, chatId);
    if (!state) return;
    const { version } = await callMessages(service, "chat", {
      about: chatId,
      body: { state, lines },
      timeoutMs,
    });
    if (
      version <= state.version ||
      !(await raiseChatVersion(db, chatId, version))
    )
      return;
  }
}

export const chatJob: Handler = ({ payload, db }) => sendChat(db, payload);

/**
 * Tells the service about a new chat before whoever made it is answered, so
 * it's there when they open it. `job` is the key of the queued job, which tries
 * again if this fails.
 */
export async function tellNow(db: Database, job: string) {
  if (!messagesService()) return;
  const row = and(eq(outbox.key, job), sql`${outbox.doneAt} is null`);
  const [queued] = await db
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(row);
  if (!queued) return;
  try {
    await sendChat(db, queued.payload, { timeoutMs: TRY_MS });
  } catch {
    // The job is still there, and tries until it works.
    return;
  }
  await db.update(outbox).set({ doneAt: now() }).where(row);
}

/** Sends a member's state as it is now, and answers with it. */
export async function sendMember(
  db: Database,
  memberId: string,
  { timeoutMs }: { timeoutMs?: number } = {},
) {
  const service = serviceNow();
  let body: Awaited<ReturnType<typeof loadMemberState>> = null;
  for (let i = 0; i < TRIES; i += 1) {
    // Taken before the read, so whoever reads later has the higher number.
    const version = await nextVersion(db);
    body = await loadMemberState(db, memberId, version);
    if (!body) break;
    const { gone = [], version: held } = await callMessages(service, "member", {
      about: memberId,
      body,
      timeoutMs,
    });
    // The service heard it from the push services, through a route of HQ's that
    // never opens the database.
    if (gone.length > 0) {
      await db
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.memberId, memberId),
            inArray(pushSubscriptions.endpoint, gone),
          ),
        );
    }
    if (held <= version) break;
    await passVersion(db, held);
  }
  return body;
}

export type EachStep = Step;
/** For a try outside any delivery, which has no steps to skip. */
export const everyStep: EachStep = (_name, fn) => fn();

/** Sends these members' states, one after another. */
export async function sendMembers(
  db: Database,
  memberIds: readonly string[],
  { timeoutMs, step = everyStep }: { timeoutMs?: number; step?: EachStep } = {},
) {
  for (const memberId of new Set(memberIds)) {
    stopIfOutOfTime();
    await step(`member:${memberId}`, async () => {
      await sendMember(db, memberId, { timeoutMs });
    });
  }
}

export const memberJob: Handler = ({ payload, step, db }) =>
  sendMembers(db, memberPayload.parse(payload).memberIds, { step });

/** Closes whatever connections these members opened before `endedAt`. */
export async function closeConnections(
  memberIds: readonly string[],
  endedAt: number,
  { timeoutMs, step = everyStep }: { timeoutMs?: number; step?: EachStep } = {},
) {
  const service = serviceNow();
  const ids = [...new Set(memberIds)];
  for (let i = 0; i < ids.length; i += LIMITS.membersInACall) {
    stopIfOutOfTime();
    await step(`close:${i}`, async () => {
      await callMessages(service, "close", {
        body: { memberIds: ids.slice(i, i + LIMITS.membersInACall), endedAt },
        timeoutMs,
      });
    });
  }
}

export const accessJob: Handler = ({ payload, step }) => {
  const { memberIds, endedAt } = accessPayload.parse(payload);
  return closeConnections(memberIds, endedAt, { step });
};

export const reportGoneJob: Handler = async ({ payload }) => {
  const { reportId } = reportGonePayload.parse(payload);
  await callMessages(serviceNow(), "delete-report", {
    about: reportId,
    body: null,
  });
};

export const resendJob: Handler = async ({ payload, step, db }) => {
  serviceNow();
  await resendChats(db, resendPayload.parse(payload), { step });
};

/** Sends the app's own name and address, and what photos and files may take. */
export async function sendSettings(
  db: Database,
  { timeoutMs }: { timeoutMs?: number } = {},
) {
  const service = serviceNow();
  const { spaceGb } = await messagesSpace(db);
  const posthog = posthogForService(process.env);
  for (let i = 0; i < TRIES; i += 1) {
    const version = await nextVersion(db);
    const { version: held } = await callMessages(service, "settings", {
      timeoutMs,
      body: {
        version,
        ...(posthog && { posthog }),
        appUrl: signInOrigin(),
        ...(process.env.VERCEL_ENV === "preview" &&
          process.env.VERCEL_AUTOMATION_BYPASS_SECRET && {
            appBypass: process.env.VERCEL_AUTOMATION_BYPASS_SECRET,
          }),
        appName: appName(await getChapterSettings(db)),
        spaceBytes: Math.round(spaceGb * GB),
      },
    });
    if (held <= version) return;
    await passVersion(db, held);
  }
}

export const settingsJob: Handler = ({ db }) => sendSettings(db);
