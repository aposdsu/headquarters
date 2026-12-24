import { and, eq, inArray, sql } from "drizzle-orm";
import { LIMITS } from "../../lib/messages/shapes.ts";
import { posthogForService } from "../../lib/posthog.ts";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  chapterSettings,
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
import { appUrl } from "../jobs/qstash.ts";
import { resendChats } from "./chats.ts";
import {
  accessPayload,
  chatPayload,
  memberPayload,
  reportGonePayload,
  resendPayload,
  TRY_MS,
} from "./queue.ts";
import { callMessages, messagesService } from "./service.ts";
import { loadChatState, loadMemberState } from "./state.ts";

// The jobs that tell the messages service what changed in HQ. Any of them can
// run late, twice or in the wrong order: each sends the newest state with a
// number that only goes up, and the service keeps the highest.

/** The service, for a job that can't do anything without it. */
export function serviceNow() {
  const service = messagesService();
  // Kept for when it's back, without counting as a failure.
  if (!service) throw new Waiting("This copy of HQ has no messages service.");
  return service;
}

/** The next number for something HQ tells the service that no chat's version counts. */
async function nextVersion(db: Database): Promise<number> {
  const { rows } = (await db.execute(
    sql`select nextval(${messagesMemberVersion.seqName!}::regclass) as next`,
  )) as unknown as { rows: { next: string | number }[] };
  return Number(rows[0]!.next);
}

/** Sends a chat's state as it is now. */
export async function sendChat(
  db: Database,
  payload: unknown,
  { timeoutMs }: { timeoutMs?: number } = {},
) {
  const { chatId, lines } = chatPayload.parse(payload);
  const service = serviceNow();
  const state = await loadChatState(db, chatId);
  if (!state) return;
  await callMessages(service, "chat", {
    about: chatId,
    body: { state, lines },
    timeoutMs,
  });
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
  // Taken before the read, so whoever reads later has the higher number.
  const version = await nextVersion(db);
  const body = await loadMemberState(db, memberId, version);
  if (body) {
    const { gone = [] } = await callMessages(service, "member", {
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

/** The room photos and files may take, in gigabytes, until the system admin sets it. */
const SPACE_GB = 5;

/** Sends the app's own name and address, and what photos and files may take. */
export async function sendSettings(
  db: Database,
  { timeoutMs }: { timeoutMs?: number } = {},
) {
  const service = serviceNow();
  const version = await nextVersion(db);
  const [space] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, "messages:space"));
  const posthog = posthogForService(process.env);
  await callMessages(service, "settings", {
    timeoutMs,
    body: {
      version,
      ...(posthog && { posthog }),
      appUrl: new URL(appUrl("/")).origin,
      appName: appName(await getChapterSettings(db)),
      spaceBytes: Math.round((Number(space?.value) || SPACE_GB) * 1e9),
    },
  });
}

export const settingsJob: Handler = ({ db }) => sendSettings(db);
