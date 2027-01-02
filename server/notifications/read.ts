import { isUuid } from "../../lib/uuid.ts";
import { TZDate } from "@date-fns/tz";
import { addDays } from "date-fns";
import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { notifications } from "../db/schema.ts";
import {
  type BannerTone,
  NOTIFICATION_ACTIONS,
  NOTIFICATION_CATEGORIES,
  type NotificationAction,
  type NotificationCategory,
  type NotificationFilters,
  type NotificationItem,
  type TextPart,
} from "./model.ts";
import { oldestKept } from "./retention.ts";

// Reading a member's notifications: the bell's count and the page's list.

/** Older ones load this many at a time. */
export const PAGE_SIZE = 50;

/** The most a catch-up for new ones returns; a longer absence reloads the page. */
export const CATCH_UP_LIMIT = 200;

/**
 * How many notifications are new to the member: the unread ones. Opening the
 * page marks what it shows read while the member is looking at it, so what
 * is unread is what arrived since. It
 * comes with each page, so nothing checks on a timer.
 */
export async function newCount(
  db: Database,
  memberId: string,
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(notifications)
    .where(
      and(
        eq(notifications.memberId, memberId),
        isNull(notifications.readAt),
        gte(notifications.createdAt, oldestKept()),
      ),
    );
  return row.n;
}

/** Where a list starts: a row's time and id, as one string. */
export function makeCursor(createdAt: Date, id: string): string {
  return `${createdAt.toISOString()}|${id}`;
}

function parseCursor(cursor: string): { at: Date; id: string } | null {
  const [at, id] = cursor.split("|");
  const date = new Date(at);
  if (!id || Number.isNaN(date.getTime())) return null;
  if (!isUuid(id)) return null;
  return { at: date, id };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The start of a chapter day, "yyyy-mm-dd", as a moment; null for anything else. */
function startOfChapterDay(day: string, timeZone: string): Date | null {
  if (!DAY.test(day)) return null;
  const [y, m, d] = day.split("-").map(Number);
  const at = new TZDate(y, m - 1, d, timeZone);
  return Number.isNaN(at.getTime()) ? null : new Date(at.getTime());
}

function filterConditions(
  f: NotificationFilters,
  timeZone: string,
  { withCategories = true } = {},
): SQL[] {
  const conditions: SQL[] = [];
  if (withCategories && f.categories.length > 0) {
    conditions.push(
      sql`${notifications.category} in (${sql.join(
        f.categories.map((c) => sql`${c}`),
        sql`, `,
      )})`,
    );
  }
  if (f.needsAction) {
    conditions.push(
      sql`cardinality(${notifications.actions}) > 0`,
      isNull(notifications.actionDone),
    );
  }
  if (f.important) {
    conditions.push(
      or(
        eq(notifications.priority, "important"),
        isNotNull(notifications.bannerTone),
        eq(notifications.popup, true),
      )!,
    );
  }
  const from = startOfChapterDay(f.from, timeZone);
  if (from) conditions.push(gte(notifications.createdAt, from));
  const to = startOfChapterDay(f.to, timeZone);
  if (to) {
    // The last day is included.
    const end = new TZDate(to.getTime(), timeZone);
    conditions.push(
      lt(notifications.createdAt, new Date(addDays(end, 1).getTime())),
    );
  }
  return conditions;
}

type Row = typeof notifications.$inferSelect;

function toItem(row: Row): NotificationItem {
  return {
    id: row.id,
    cursor: makeCursor(row.createdAt, row.id),
    category: row.category as NotificationCategory,
    kind: row.kind,
    icon: row.icon,
    parts: row.parts as TextPart[],
    href: row.href,
    createdAt: row.createdAt.toISOString(),
    isNew: row.readAt === null,
    actions: row.actions.filter((a): a is NotificationAction =>
      (NOTIFICATION_ACTIONS as readonly string[]).includes(a),
    ),
    actionDone: (row.actionDone as NotificationAction | null) ?? null,
    announcement: row.priority
      ? {
          tone: row.bannerTone as BannerTone | null,
          priority: row.priority as "standard" | "important",
          popup: row.popup,
          execBoard: row.execBoard,
        }
      : null,
  };
}

/**
 * One of a member's own notifications, within the 12 months the page shows,
 * or null: someone else's answers the same as one that isn't there.
 */
export async function getNotification(
  db: Database,
  memberId: string,
  id: string,
): Promise<NotificationItem | null> {
  const [row] = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.id, id),
        eq(notifications.memberId, memberId),
        gte(notifications.createdAt, oldestKept()),
      ),
    )
    .limit(1);
  return row ? toItem(row) : null;
}

/**
 * One batch of a member's notifications, newest first, within the 12 months
 * the page shows. `before` continues down the list; `after` catches up on
 * what arrived since a row the page already has (still newest first).
 */
export async function listNotifications(
  db: Database,
  memberId: string,
  {
    filters,
    timeZone,
    before,
    after,
    limit = PAGE_SIZE,
  }: {
    filters: NotificationFilters;
    timeZone: string;
    before?: string;
    after?: string;
    limit?: number;
  },
): Promise<{ items: NotificationItem[]; hasMore: boolean }> {
  const conditions: SQL[] = [
    eq(notifications.memberId, memberId),
    gte(notifications.createdAt, oldestKept()),
    ...filterConditions(filters, timeZone),
  ];
  const b = before ? parseCursor(before) : null;
  if (b) {
    conditions.push(
      or(
        lt(notifications.createdAt, b.at),
        and(eq(notifications.createdAt, b.at), lt(notifications.id, b.id)),
      )!,
    );
  }
  const a = after ? parseCursor(after) : null;
  if (a) {
    conditions.push(
      or(
        gt(notifications.createdAt, a.at),
        and(eq(notifications.createdAt, a.at), gt(notifications.id, a.id)),
      )!,
    );
  }
  const take = a ? CATCH_UP_LIMIT : Math.min(Math.max(limit, 1), PAGE_SIZE);
  const rows = await db
    .select()
    .from(notifications)
    .where(and(...conditions))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(take + 1);
  return {
    items: rows.slice(0, take).map(toItem),
    hasMore: rows.length > take,
  };
}

/** How many match the filters, and how many each kind would, for the Filter panel. */
export async function countNotifications(
  db: Database,
  memberId: string,
  filters: NotificationFilters,
  timeZone: string,
): Promise<{
  total: number;
  byCategory: Record<NotificationCategory, number>;
}> {
  const base = [
    eq(notifications.memberId, memberId),
    gte(notifications.createdAt, oldestKept()),
  ];
  // Each kind's count ignores the kinds ticked, so it says what ticking it adds.
  const perCategory = await db
    .select({ category: notifications.category, n: count() })
    .from(notifications)
    .where(
      and(
        ...base,
        ...filterConditions(filters, timeZone, { withCategories: false }),
      ),
    )
    .groupBy(notifications.category);
  const byCategory = Object.fromEntries(
    NOTIFICATION_CATEGORIES.map((c) => [c, 0]),
  ) as Record<NotificationCategory, number>;
  for (const row of perCategory) {
    if (row.category in byCategory) {
      byCategory[row.category as NotificationCategory] = row.n;
    }
  }
  const total =
    filters.categories.length === 0
      ? Object.values(byCategory).reduce((a, b) => a + b, 0)
      : filters.categories.reduce((sum, c) => sum + byCategory[c], 0);
  return { total, byCategory };
}

/** Reads the filters from a request's query: anything unreadable is left off. */
export function filtersFromParams(
  params: URLSearchParams,
): NotificationFilters {
  const kinds = (params.get("kind") ?? "").split(",");
  return {
    categories: NOTIFICATION_CATEGORIES.filter((c) => kinds.includes(c)),
    needsAction: params.get("needs") === "1",
    important: params.get("important") === "1",
    from: DAY.test(params.get("from") ?? "") ? params.get("from")! : "",
    to: DAY.test(params.get("to") ?? "") ? params.get("to")! : "",
  };
}
