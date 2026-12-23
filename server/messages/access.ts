import { and, eq, inArray, isNull } from "drizzle-orm";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { accounts, admins, members } from "../db/schema.ts";
import { isOnForAnyone, whoHas } from "../features/check.ts";
import { transactionThenDeliver } from "../jobs/outbox.ts";
import { getTwoStepSettings } from "../two-step.ts";
import { resendDirectChats } from "./chats.ts";
import { queueAccessEnded, queueFollow, queueMembers } from "./queue.ts";
import { messagesService } from "./service.ts";

// Who can use Messages, and telling the service when that changes. Losing it
// never costs anyone their place in a chat: their connections close, nobody
// can write to them one to one, and it's all as it was once they're back.

/**
 * Of these members, or of everyone, those who can use Messages: it's switched
 * on for them, they're in the chapter with an account, and nothing keeps them
 * from signing in. `day` asks as if today were another day, for the days a
 * term begins or ends.
 */
export async function whoMayUse(
  db: Database,
  { memberIds, day }: { memberIds?: readonly string[]; day?: string } = {},
): Promise<Set<string>> {
  const has = await whoHas(db, "messages", day);
  if (!has || memberIds?.length === 0) return new Set();
  const rows = await db
    .select({
      id: members.id,
      setUp: accounts.twoFactorEnabled,
      admin: admins.memberId,
    })
    .from(members)
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .leftJoin(admins, eq(admins.memberId, members.id))
    .where(
      and(
        isNull(members.removedAt),
        isNull(accounts.passwordResetForcedAt),
        memberIds ? inArray(members.id, [...memberIds]) : undefined,
      ),
    );
  const rules = await getTwoStepSettings(db);
  const asked =
    rules.everyone === "required" || rules.admins === "required"
      ? await whoHas(db, "two-step-sign-in", day)
      : null;
  const mustSetUp = (m: (typeof rows)[number]) =>
    !m.setUp &&
    (m.admin ? rules.admins : rules.everyone) === "required" &&
    Boolean(asked?.(m.id));
  return new Set(
    rows.filter((m) => has(m.id) && !mustSetUp(m)).map((m) => m.id),
  );
}

/**
 * Runs work that can change who may use Messages, such as giving out a
 * position, and tells the service about everyone it did. Whoever lost it has
 * their connections closed, however they lost it.
 */
export async function keepingAccessInStep<T>(
  tx: Database,
  work: () => Promise<T>,
): Promise<T> {
  if (!messagesService()) return work();
  const before = await whoMayUse(tx);
  const result = await work();
  await tell(tx, compare(before, await whoMayUse(tx)));
  return result;
}

/**
 * The same for a command run against the database from someone's computer,
 * which doesn't know whether the app has a messages service: it leaves a job
 * for the app, which does.
 */
export async function keepingAccessInStepLater<T>(
  tx: Database,
  work: () => Promise<T>,
): Promise<T> {
  const before = await whoMayUse(tx);
  const result = await work();
  const { lost, gained } = compare(before, await whoMayUse(tx));
  await queueFollow(tx, lost, gained);
  return result;
}

/** What `keepingAccessInStepLater` left, carried out in the app. */
export async function followLater(
  db: Database,
  { lost, gained }: { lost: string[]; gained: string[] },
) {
  if (!messagesService()) return;
  // Delivered at once: this runs in a delivery that has already read its list.
  await transactionThenDeliver(db, (tx) => tell(tx, { lost, gained }));
}

/**
 * For the days a term begins or ends by its dates alone, when what people hold
 * changes with nobody saving anything. Safe to run twice in a day.
 */
export async function followNewDay(db: Database): Promise<void> {
  if (!messagesService()) return;
  const { timeZone } = await getChapterSettings(db);
  const today = chapterToday(timeZone);
  const yesterday = formatChapterTime(
    new Date(now().getTime() - 24 * 60 * 60_000),
    timeZone,
    "yyyy-MM-dd",
  );
  await db.transaction(async (tx) => {
    await tell(
      tx,
      compare(
        await whoMayUse(tx, { day: yesterday }),
        await whoMayUse(tx, { day: today }),
      ),
      today,
    );
  });
}

/**
 * Sends everyone's state once a day. The service lets in only the members it
 * has heard of, so this is what repairs one it missed: the switch was on
 * before HQ had a service, say.
 */
export async function tellEveryone(db: Database): Promise<void> {
  if (!messagesService()) return;
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  // One job for all of them, and one a day however often the sweep runs.
  await db.transaction(async (tx) => {
    await queueMembers(tx, [...(await whoMayUse(tx))], `everyone:${today}`);
  });
}

const compare = (before: ReadonlySet<string>, after: ReadonlySet<string>) => ({
  lost: [...before].filter((id) => !after.has(id)),
  gained: [...after].filter((id) => !before.has(id)),
});

async function tell(
  tx: Database,
  { lost, gained }: { lost: string[]; gained: string[] },
  key?: string,
) {
  await queueAccessEnded(tx, lost, key);
  await accessChanged(tx, [...lost, ...gained], key);
}

/**
 * Tells the service about members whose name, devices or choices changed.
 * While Messages is off for everyone it isn't told: turning it on sends the
 * state of everyone it's on for.
 */
export async function membersChanged(
  tx: Database,
  memberIds: readonly string[],
) {
  if (memberIds.length === 0 || !messagesService()) return;
  if (await isOnForAnyone(tx, "messages")) await queueMembers(tx, memberIds);
}

/**
 * An account's sessions were ended on purpose, so its member's connections
 * close too. The system admin login has no member, and nothing to close.
 */
export async function sessionsEnded(tx: Database, accountId: string) {
  if (!messagesService()) return;
  const [member] = await tx
    .select({ id: members.id })
    .from(members)
    .where(eq(members.accountId, accountId));
  if (!member || !(await isOnForAnyone(tx, "messages"))) return;
  await queueAccessEnded(tx, [member.id]);
  await accessChanged(tx, [member.id]);
}

/** Tells the service what these members may do now, and whom that lets write to them. */
export async function accessChanged(
  tx: Database,
  memberIds: readonly string[],
  key?: string,
) {
  await queueMembers(tx, memberIds, key);
  await resendDirectChats(tx, memberIds);
}
