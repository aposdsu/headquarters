import { and, eq, inArray, isNull } from "drizzle-orm";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { accounts, admins, members } from "../db/schema.ts";
import { whoHas } from "../features/check.ts";
import { getTwoStepSettings } from "../two-step.ts";
import { resendDirectChats } from "./chats.ts";
import { queueAccessEnded, queueMembers } from "./queue.ts";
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
  await tellChanged(tx, before, await whoMayUse(tx));
  return result;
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
    await tellChanged(
      tx,
      await whoMayUse(tx, { day: yesterday }),
      await whoMayUse(tx, { day: today }),
      today,
    );
  });
}

async function tellChanged(
  tx: Database,
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
  key?: string,
) {
  const lost = [...before].filter((id) => !after.has(id));
  const gained = [...after].filter((id) => !before.has(id));
  await queueAccessEnded(tx, lost, key);
  await accessChanged(tx, [...lost, ...gained], key);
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
