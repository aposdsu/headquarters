import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Actor } from "./actions/define.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  chapterSettings,
  members,
  storedFiles,
  storeItems,
  storeItemSizes,
  storeOrders,
  type StoreOrderStatus,
} from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import { loadMemberNames, loadNamesOrFormer } from "./members/name.ts";
import { type Access, can, loadAccess } from "./permissions/check.ts";
import { holdersOf } from "./permissions/last-admin.ts";
import { allIn } from "./in-turn.ts";
import { signDownload } from "./storage/client.ts";

// What the store's pages read: the items, an item, and orders. Amounts are
// whole cents. The store manager is whoever has "Manage the store"; they see
// hidden items and everyone's orders. While the store switch is off for the
// reader, every read finds nothing.

const DAY_MS = 86_400_000;
/** A member's picked-up orders leave their list this long after pickup. */
const PICKED_UP_SHOWN_DAYS = 30;

export type StoreSize = { size: string; priceCents: number };

export type StoreItem = {
  id: string;
  name: string;
  description: string | null;
  hidden: boolean;
  sizes: StoreSize[];
  photoFileId: string | null;
  /** A link to the photo for an hour, or null without one. */
  photoUrl: string | null;
  hasOrders: boolean;
};

export type StoreOrder = {
  id: string;
  number: number;
  memberId: string;
  memberName: string;
  itemId: string;
  itemName: string;
  /** "" for an item with one size only. */
  size: string;
  quantity: number;
  totalCents: number;
  status: StoreOrderStatus;
  orderedAt: Date;
  pickedUpAt: Date | null;
};

/** The chapter's chapter_settings row for its Venmo account. */
export const VENMO_ACCOUNT = "venmoAccount";

/** The Venmo account members pay store orders to, such as "@chapter", or null. */
export async function getVenmoAccount(db: Database): Promise<string | null> {
  const [row] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, VENMO_ACCOUNT));
  return row?.value ?? null;
}

/**
 * Whether the chapter's Venmo account can be set: by someone who can change
 * chapter settings, while dues or the store is on, since both pay by it.
 */
export async function setsVenmo(db: Database, access: Access) {
  return (
    can(access, "change-chapter-settings") &&
    ((await isOn(db, "dues", access)) || (await isOn(db, "store", access)))
  );
}

/** Whether this member runs the store: adds items and marks orders. */
export function runsStore(access: Access): boolean {
  return can(access, "manage-the-store");
}

/** The reader's access, or null when the store is off for them. */
async function storeAccess(db: Database, actor: Actor | null) {
  if (!actor) return null;
  const access = await loadAccess(db, actor.memberId);
  return (await isOn(db, "store", access)) ? access : null;
}

async function photoUrls(db: Database, fileIds: string[]) {
  if (fileIds.length === 0) return new Map<string, string>();
  const files = await db
    .select({
      id: storedFiles.id,
      bucket: storedFiles.bucket,
      key: storedFiles.key,
    })
    .from(storedFiles)
    .where(
      and(
        inArray(storedFiles.id, fileIds),
        sql`${storedFiles.deletedAt} is null`,
      ),
    );
  const urls = await Promise.all(
    files.map((f) => signDownload(f.bucket, f.key)),
  );
  return new Map(files.map((f, i) => [f.id, urls[i]!]));
}

async function loadItems(
  db: Database,
  where: ReturnType<typeof eq> | undefined,
): Promise<StoreItem[]> {
  const items = await db
    .select({
      id: storeItems.id,
      name: storeItems.name,
      description: storeItems.description,
      hidden: storeItems.hidden,
      photoFileId: storeItems.photoFileId,
      // `eq` keeps the table names, which Drizzle drops from a bare column when
      // a query has one table; without them this compares the wrong ids.
      hasOrders: sql<boolean>`exists (select 1 from ${storeOrders} where ${eq(storeOrders.itemId, storeItems.id)})`,
    })
    .from(storeItems)
    .where(where)
    .orderBy(desc(storeItems.createdAt), asc(storeItems.name));
  if (items.length === 0) return [];
  const sizes = await db
    .select()
    .from(storeItemSizes)
    .where(
      inArray(
        storeItemSizes.itemId,
        items.map((i) => i.id),
      ),
    )
    .orderBy(asc(storeItemSizes.position));
  const urls = await photoUrls(
    db,
    items.flatMap((i) => i.photoFileId ?? []),
  );
  return items.map((i) => ({
    ...i,
    sizes: sizes
      .filter((s) => s.itemId === i.id)
      .map(({ size, priceCents }) => ({ size, priceCents })),
    photoUrl: i.photoFileId ? (urls.get(i.photoFileId) ?? null) : null,
  }));
}

/** The store's items, newest first; hidden ones only for the store manager. */
export async function listStoreItems(
  db: Database,
  actor: Actor | null,
): Promise<StoreItem[]> {
  const access = await storeAccess(db, actor);
  if (!access) return [];
  return loadItems(
    db,
    runsStore(access) ? undefined : eq(storeItems.hidden, false),
  );
}

/** One item, or null when it doesn't exist or is hidden from the reader. */
export async function getStoreItem(
  db: Database,
  actor: Actor | null,
  itemId: string,
): Promise<StoreItem | null> {
  const access = await storeAccess(db, actor);
  if (!access) return null;
  const [item] = await loadItems(db, eq(storeItems.id, itemId));
  if (!item || (item.hidden && !runsStore(access))) return null;
  return item;
}

async function loadOrders(
  db: Database,
  where: ReturnType<typeof and>,
): Promise<StoreOrder[]> {
  const rows = await db
    .select({
      id: storeOrders.id,
      number: storeOrders.number,
      memberId: storeOrders.memberId,
      itemId: storeOrders.itemId,
      itemName: storeOrders.itemName,
      size: storeOrders.size,
      quantity: storeOrders.quantity,
      totalCents: storeOrders.totalCents,
      status: storeOrders.status,
      orderedAt: storeOrders.orderedAt,
      pickedUpAt: storeOrders.pickedUpAt,
    })
    .from(storeOrders)
    .where(where)
    .orderBy(desc(storeOrders.number));
  const names = await loadMemberNames(
    db,
    rows.map((r) => r.memberId),
  );
  return rows.map((r) => ({
    ...r,
    memberName: names.get(r.memberId)?.name ?? "",
  }));
}

/** Everyone's orders, newest first, for the store manager only. */
export async function listOrders(
  db: Database,
  actor: Actor | null,
  { status }: { status?: StoreOrderStatus },
): Promise<StoreOrder[]> {
  const access = await storeAccess(db, actor);
  if (!access || !runsStore(access)) return [];
  return loadOrders(
    db,
    and(status ? eq(storeOrders.status, status) : undefined),
  );
}

/** How many orders the store manager has in each status. */
export async function countOrders(
  db: Database,
  actor: Actor | null,
): Promise<Record<StoreOrderStatus, number>> {
  const counts = { "not-paid": 0, paid: 0, "picked-up": 0 };
  const access = await storeAccess(db, actor);
  if (!access || !runsStore(access)) return counts;
  const rows = await db
    .select({ status: storeOrders.status, n: sql<number>`count(*)::int` })
    .from(storeOrders)
    .groupBy(storeOrders.status);
  for (const r of rows) counts[r.status] = r.n;
  return counts;
}

/**
 * The reader's own orders, newest first. Picked-up orders drop off 30 days
 * after pickup.
 */
export async function listMyOrders(
  db: Database,
  actor: Actor | null,
): Promise<StoreOrder[]> {
  const access = await storeAccess(db, actor);
  if (!access) return [];
  const since = new Date(now().getTime() - PICKED_UP_SHOWN_DAYS * DAY_MS);
  return loadOrders(
    db,
    and(
      eq(storeOrders.memberId, access.memberId),
      sql`(${storeOrders.pickedUpAt} is null or ${storeOrders.pickedUpAt} >= ${since})`,
    ),
  );
}

/** Whether the reader may see this member's unpaid orders as money owed. */
function seesOwed(access: Access, memberId: string) {
  return (
    memberId === access.memberId ||
    runsStore(access) ||
    can(access, "manage-dues-and-fees")
  );
}

/**
 * A member's orders not paid yet, oldest first, for What I owe and their
 * money account: the reader's own, or anyone's for someone with Manage the
 * store or Manage dues and fees. Empty while the store is off for the reader.
 */
export async function listUnpaidOrders(
  db: Database,
  actor: Actor | null,
  memberId: string,
): Promise<StoreOrder[]> {
  const access = await storeAccess(db, actor);
  if (!access || !seesOwed(access, memberId)) return [];
  const orders = await loadOrders(
    db,
    and(eq(storeOrders.memberId, memberId), eq(storeOrders.status, "not-paid")),
  );
  return orders.reverse();
}

/**
 * What each member owes on orders not paid, in cents, for Who owes what.
 * Empty while the store is off for the reader or they can't see dues.
 */
export async function unpaidOrderTotals(
  db: Database,
  actor: Actor | null,
): Promise<Map<string, number>> {
  const access = await storeAccess(db, actor);
  if (!access || !can(access, "manage-dues-and-fees")) return new Map();
  const rows = await db
    .select({
      memberId: storeOrders.memberId,
      cents: sql<number>`sum(${storeOrders.totalCents})::int`,
    })
    .from(storeOrders)
    .where(eq(storeOrders.status, "not-paid"))
    .groupBy(storeOrders.memberId);
  return new Map(rows.map((r) => [r.memberId, r.cents]));
}

/** One order not paid, as Who owes what's Description names it. */
export type OrderLine = { name: string; cents: number };

/**
 * The orders not paid, by member, with what was ordered and what each costs.
 * Empty wherever `unpaidOrderTotals` is.
 */
export async function unpaidOrderLines(
  db: Database,
  actor: Actor | null,
): Promise<Map<string, OrderLine[]>> {
  const access = await storeAccess(db, actor);
  if (!access || !can(access, "manage-dues-and-fees")) return new Map();
  const rows = await db
    .select({
      memberId: storeOrders.memberId,
      itemName: storeOrders.itemName,
      size: storeOrders.size,
      quantity: storeOrders.quantity,
      cents: storeOrders.totalCents,
    })
    .from(storeOrders)
    .where(eq(storeOrders.status, "not-paid"))
    .orderBy(storeOrders.number);
  const lines = new Map<string, OrderLine[]>();
  for (const r of rows) {
    const size = r.size ? ` (${r.size})` : "";
    const many = r.quantity > 1 ? ` × ${r.quantity}` : "";
    lines.set(r.memberId, [
      ...(lines.get(r.memberId) ?? []),
      { name: `Store order: ${r.itemName}${size}${many}`, cents: r.cents },
    ]);
  }
  return lines;
}

/**
 * One order with how to pay for it, for the member who placed it or the
 * store manager; null for anyone else.
 */
export async function getOrder(
  db: Database,
  actor: Actor | null,
  orderId: string,
): Promise<
  | (StoreOrder & {
      venmoAccount: string | null;
      /** "Mon, Mar 15" in the chapter's time zone, once it's picked up. */
      pickedUpOn: string | null;
      /** Who to collect a paid order from: everyone who runs the store. */
      runners: string[];
    })
  | null
> {
  const access = await storeAccess(db, actor);
  if (!access) return null;
  const [order] = await loadOrders(db, and(eq(storeOrders.id, orderId)));
  if (!order) return null;
  if (order.memberId !== access.memberId && !runsStore(access)) return null;
  const [venmoAccount, pickedUpOn, runners] = await allIn(db, [
    () => getVenmoAccount(db),
    () =>
      order.status === "picked-up" ? pickedUpDay(db, order.pickedUpAt) : null,
    () => (order.status === "paid" ? storeRunners(db) : []),
  ]);
  return { ...order, venmoAccount, pickedUpOn, runners };
}

async function pickedUpDay(db: Database, at: Date | null) {
  if (!at) return null;
  const { timeZone } = await getChapterSettings(db);
  return format(new TZDate(at, timeZone), "EEE, MMM d");
}

/**
 * The names of everyone with Manage the store, A to Z. Removing someone from
 * the chapter leaves their admin row and grants in place, so they're left out
 * here, or a member would be sent to someone who's gone.
 */
async function storeRunners(db: Database): Promise<string[]> {
  const holders = [...(await holdersOf(db, "manage-the-store"))];
  if (holders.length === 0) return [];
  const current = await db
    .select({ id: members.id })
    .from(members)
    .where(
      and(
        inArray(members.id, holders),
        isNull(members.removedAt),
        isNull(members.deletedAt),
      ),
    );
  const ids = current.map((m) => m.id);
  const names = await loadNamesOrFormer(db, ids);
  return ids
    .map((id) => names.get(id)?.name ?? "")
    .filter(Boolean)
    .sort((x, y) => x.localeCompare(y));
}
