import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { accounts, admins, chatMembers, members } from "../db/schema.ts";
import { defaultState, isOnForAnyoneNow, whoHas } from "../features/check.ts";
import { transactionThenDeliver } from "../jobs/outbox.ts";
import { getTwoStepSettings } from "../two-step.ts";
import { followChapterChats } from "./chapter-chats.ts";
import {
  queueAccessEnded,
  queueErase,
  queueMembers,
  queueResend,
  queueSettings,
} from "./queue.ts";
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
 * their connections closed, however they lost it. The same work decides who the
 * chapter's chats are for, so those are brought in step too, and first: turning
 * Messages on sends every chat as it is by then.
 */
export async function keepingAccessInStep<T>(
  tx: Database,
  work: () => Promise<T>,
): Promise<T> {
  const heard = messagesService() !== null;
  const before = heard ? await whoMayUse(tx) : null;
  const pushedBefore = heard ? await whoHas(tx, "push-notifications") : null;
  const result = await work();
  await followChapterChats(tx);
  if (before) {
    const after = await whoMayUse(tx);
    await tell(tx, before, after);
    const pushed = await whoHas(tx, "push-notifications");
    await membersChanged(
      tx,
      [...after].filter(
        (id) =>
          before.has(id) &&
          Boolean(pushedBefore?.(id)) !== Boolean(pushed?.(id)),
      ),
    );
  }
  return result;
}

/**
 * A switch was changed from the command line, which leaves it to the app to
 * tell the service. Who had Messages before isn't known, so it's told about
 * everyone, unless it's off and was already. `pushes` is for the push
 * notifications switch, which leaves who has Messages as it was. What a switch nobody had set meant
 * is this copy's to say: off on the live site, on in a preview.
 */
export async function followSwitch(
  db: Database,
  { was, pushes }: { was: "on" | "off" | "unset"; pushes?: boolean },
): Promise<void> {
  await transactionThenDeliver(db, async (tx) => {
    // Only whether they get pushes changed, which goes with who they are.
    if (pushes) return membersChanged(tx, [...(await whoMayUse(tx))]);
    await followChapterChats(tx);
    if (!messagesService()) return;
    const on = await isOnForAnyoneNow(tx, "messages");
    const wasOn = was === "on" || (was === "unset" && defaultState() !== "off");
    if (!on && !wasOn) return;
    const may = await whoMayUse(tx);
    const everyone = await tx
      .select({ id: members.id })
      .from(members)
      .where(isNotNull(members.accountId));
    const cannot = everyone.flatMap(({ id }) => (may.has(id) ? [] : [id]));
    if (on) await catchUp(tx, may);
    await accessEnds(tx, cannot);
  });
}

/**
 * For the days a term begins or ends by its dates alone, when what people hold
 * changes with nobody saving anything. Safe to run twice in a day.
 */
export async function followNewDay(tx: Database): Promise<void> {
  if (!messagesService()) return;
  const { timeZone } = await getChapterSettings(tx);
  const today = chapterToday(timeZone);
  const yesterday = formatChapterTime(
    new Date(now().getTime() - 24 * 60 * 60_000),
    timeZone,
    "yyyy-MM-dd",
  );
  await tell(
    tx,
    await whoMayUse(tx, { day: yesterday }),
    await whoMayUse(tx, { day: today }),
    today,
  );
}

/**
 * Sends the app's settings and the state of everyone who has Messages, once a
 * day. The service lets in only the members it has heard of, so this is what
 * repairs one it missed: the switch was on before HQ had a service, say.
 */
export async function tellEveryone(tx: Database): Promise<void> {
  if (!messagesService()) return;
  const today = chapterToday((await getChapterSettings(tx)).timeZone);
  // One job for all of them, and one a day however often the sweep runs.
  const may = await whoMayUse(tx);
  if (may.size === 0) return;
  // The app's address is set where it's hosted, so nothing in HQ says when it
  // changed.
  await queueSettings(tx);
  await queueMembers(tx, [...may], { key: `everyone:${today}` });
}

/** Tells the service about everyone who gained Messages or lost it. */
async function tell(
  tx: Database,
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
  key?: string,
) {
  const lost = [...before].filter((id) => !after.has(id));
  const gained = [...after].filter((id) => !before.has(id));
  if (before.size === 0 && after.size > 0) await catchUp(tx, after);
  else await accessChanged(tx, gained, { key });
  // A key of its own, or it would be the same job as the one for who gained.
  await accessEnds(tx, lost, key && `${key}:lost`);
}

/**
 * The first people have Messages, after nobody had: the app's settings and
 * their state, then every chat there is and whoever else is in one, because
 * nothing that changed while it was off was sent.
 */
async function catchUp(tx: Database, may: ReadonlySet<string>) {
  await queueSettings(tx);
  await queueMembers(tx, [...may]);
  const inChats = await tx
    .selectDistinct({
      id: chatMembers.memberId,
      deletedAt: members.deletedAt,
    })
    .from(chatMembers)
    .innerJoin(members, eq(members.id, chatMembers.memberId))
    .orderBy(chatMembers.memberId);
  await queueMembers(
    tx,
    // The service has erased whoever's account is deleted.
    inChats.flatMap((m) => (m.deletedAt || may.has(m.id) ? [] : [m.id])),
  );
  await queueResend(
    tx,
    inChats.map((m) => m.id),
    { every: true },
  );
}

/** Closes these members' connections, although nobody may have Messages now. */
async function accessEnds(
  tx: Database,
  memberIds: readonly string[],
  key?: string,
) {
  await queueAccessEnded(tx, memberIds, { key, whileOff: true });
  await accessChanged(tx, memberIds, { key, whileOff: true });
}

/**
 * A member's account was deleted: the service erases everything they wrote and
 * all it holds about them, and every chat they are or were in is sent again
 * without their name. Also while Messages is off, if they were ever in one.
 */
export async function accountDeleted(tx: Database, memberId: string) {
  const whileOff =
    (await tx.$count(chatMembers, eq(chatMembers.memberId, memberId))) > 0;
  await queueErase(tx, memberId, { whileOff });
  await queueResend(tx, [memberId], { every: true, whileOff });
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
  await queueMembers(tx, memberIds);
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
  if (!member) return;
  await queueAccessEnded(tx, [member.id]);
  await accessChanged(tx, [member.id]);
}

/** Tells the service what these members may do now, and whom that lets write to them. */
export async function accessChanged(
  tx: Database,
  memberIds: readonly string[],
  how: { key?: string; whileOff?: boolean } = {},
) {
  await queueMembers(tx, memberIds, how);
  await queueResend(tx, memberIds, how);
}
