import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { money, readMoney } from "../../lib/money.ts";
import { itemAndSize } from "../../lib/store.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  chapterSettings,
  notifications,
  storedFiles,
  storeItems,
  storeItemSizes,
  storeOrders,
} from "../db/schema.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { sendNotification } from "../notifications/send.ts";
import { removeStoredFileAfterCommit } from "../storage/files.ts";
import { setsVenmo, VENMO_ACCOUNT } from "../store.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";

// The chapter store: whoever has "Manage the store" (the Treasurer, to
// start) lists items with a price for each size; members order, and pay
// outside HQ, by Venmo. The store manager then marks each order paid, which
// tells the member, and picked up. HQ never takes a payment. Items are always
// open and unlimited: no stock count and no closing date. Money is typed as dollars and
// cents ("35", "35.00") and kept as whole cents.

const FEATURE = "store";
const MANAGER = "manage-the-store";

/** Most of one item a member can order at once; more is a typo. */
const MAX_QUANTITY = 20;

// Placeholder copy, not yet worded by the designer, except "Choose a size.".
const NAME_EMPTY = "Enter the item's name.";
const SIZE_EMPTY = "Enter a size.";
const SIZE_TWICE = "Each size can be listed once.";
const NO_PRICE = "Add a price.";
const CHOOSE_SIZE = "Choose a size.";

const sizeInput = z.object({
  size: z.string().trim().max(20),
  price: z.string().max(20),
});

/** An item as the form sends it; a one-size item is one size named "". */
const itemFields = {
  name: z.string().trim().min(1, NAME_EMPTY).max(80),
  description: z
    .string()
    .trim()
    .max(2000)
    .nullish()
    .transform((d) => d || null),
  hidden: z.boolean().default(false),
  photoFileId: z.uuid().nullish(),
  sizes: z
    .array(sizeInput)
    .min(1, NO_PRICE)
    .max(20)
    .transform((sizes, ctx) => {
      const out: { size: string; priceCents: number }[] = [];
      sizes.forEach(({ size, price }, i) => {
        const cents = readMoney(price);
        if (typeof cents !== "number") {
          ctx.addIssue({ code: "custom", message: cents.error, path: [i] });
        } else if (!size && sizes.length > 1) {
          ctx.addIssue({ code: "custom", message: SIZE_EMPTY, path: [i] });
        } else if (
          out.some((s) => s.size.toLowerCase() === size.toLowerCase())
        ) {
          ctx.addIssue({ code: "custom", message: SIZE_TWICE, path: [i] });
        } else {
          out.push({ size, priceCents: cents });
        }
      });
      return out;
    }),
};

/**
 * Checks the photo is a finished store-photo upload of the member's own, or
 * one the item already has, and returns its id.
 */
async function checkPhoto(
  tx: Database,
  memberId: string,
  fileId: string,
  current: string | null,
) {
  if (fileId === current) return fileId;
  const [file] = await tx
    .select({ id: storedFiles.id })
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.id, fileId),
        eq(storedFiles.uploadedBy, memberId),
        eq(storedFiles.kind, "store-photo"),
        isNotNull(storedFiles.confirmedAt),
        isNull(storedFiles.deletedAt),
      ),
    );
  // Placeholder copy, not yet worded by the designer.
  if (!file) throw new InvalidInput("photoFileId", "Upload the photo again.");
  return file.id;
}

async function writeSizes(
  tx: Database,
  itemId: string,
  sizes: { size: string; priceCents: number }[],
) {
  await tx.delete(storeItemSizes).where(eq(storeItemSizes.itemId, itemId));
  await tx
    .insert(storeItemSizes)
    .values(sizes.map((s, position) => ({ ...s, itemId, position })));
}

/** Deletes a photo the item no longer uses. */
async function dropPhoto(
  tx: Database,
  fileId: string | null,
  memberId: string,
  reason: string,
) {
  if (!fileId) return;
  const [file] = await tx
    .select()
    .from(storedFiles)
    .where(and(eq(storedFiles.id, fileId), isNull(storedFiles.deletedAt)));
  if (file) await removeStoredFileAfterCommit(tx, file, memberId, reason);
}

export const createStoreItem = defineAction({
  name: "store.create-item",
  input: z.object({ id: z.uuid().optional(), ...itemFields }),
  permission: MANAGER,
  feature: FEATURE,
  once: (input) => input,
  run: async ({ tx, actor, input }) => {
    const id = input.id ?? randomUUID();
    const [made] = await tx
      .insert(storeItems)
      .values({
        id,
        name: input.name,
        description: input.description,
        hidden: input.hidden,
      })
      .onConflictDoNothing()
      .returning({ id: storeItems.id, name: storeItems.name });
    // A double submit: the first one made it.
    if (!made) return { id, name: input.name, created: false };
    if (input.photoFileId) {
      const photoFileId = await checkPhoto(
        tx,
        actor.memberId,
        input.photoFileId,
        null,
      );
      await tx
        .update(storeItems)
        .set({ photoFileId })
        .where(eq(storeItems.id, id));
    }
    await writeSizes(tx, id, input.sizes);
    return { ...made, created: true };
  },
  audit: (_input, item) =>
    item.created
      ? {
          summary: "Added a store item",
          recordType: "store-item",
          recordId: item.id,
          recordName: item.name,
        }
      : null,
});

/** Lock the item, or refuse it as gone. */
async function lockItem(tx: Database, itemId: string) {
  const [item] = await tx
    .select()
    .from(storeItems)
    .where(eq(storeItems.id, itemId))
    .for("update");
  if (!item) throw new NotFound("That item");
  return item;
}

export const updateStoreItem = defineAction({
  name: "store.update-item",
  input: z.object({ itemId: z.uuid(), ...itemFields }),
  permission: MANAGER,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const item = await lockItem(tx, input.itemId);
    const photoFileId = input.photoFileId
      ? await checkPhoto(
          tx,
          actor.memberId,
          input.photoFileId,
          item.photoFileId,
        )
      : null;
    await tx
      .update(storeItems)
      .set({
        name: input.name,
        description: input.description,
        hidden: input.hidden,
        photoFileId,
      })
      .where(eq(storeItems.id, item.id));
    // Orders keep the size and price they were placed at, so sizes change
    // freely.
    await writeSizes(tx, item.id, input.sizes);
    if (item.photoFileId !== photoFileId) {
      await dropPhoto(
        tx,
        item.photoFileId,
        actor.memberId,
        photoFileId ? "Replaced by a new store photo" : "Store photo removed",
      );
    }
    return { id: item.id, name: input.name };
  },
  audit: (_input, item) => ({
    summary: "Changed a store item",
    recordType: "store-item",
    recordId: item.id,
    recordName: item.name,
  }),
});

/** Deletes an item nobody has ordered; one with orders can only be hidden. */
export const deleteStoreItem = defineAction({
  name: "store.delete-item",
  input: z.object({ itemId: z.uuid() }),
  permission: MANAGER,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const item = await lockItem(tx, input.itemId);
    const [ordered] = await tx
      .select({ id: storeOrders.id })
      .from(storeOrders)
      .where(eq(storeOrders.itemId, item.id))
      .limit(1);
    if (ordered) {
      throw new InvalidInput(
        "",
        "This item has orders, so it can be hidden but not deleted.",
      );
    }
    await tx.delete(storeItems).where(eq(storeItems.id, item.id));
    await dropPhoto(tx, item.photoFileId, actor.memberId, "Store item deleted");
    return { id: item.id, name: item.name };
  },
  audit: (_input, item) => ({
    summary: "Deleted a store item",
    recordType: "store-item",
    recordId: item.id,
    recordName: item.name,
  }),
});

/**
 * A member orders an item in one of its sizes. The price comes from the item,
 * never the form. The order starts unpaid: the member pays outside HQ.
 */
export const placeOrder = defineAction({
  name: "store.place-order",
  input: z.object({
    id: z.uuid().optional(),
    itemId: z.uuid(),
    size: z.string().trim().max(20),
    quantity: z.coerce
      .number<number | string>()
      .int()
      // Placeholder copy, not yet worded by the designer.
      .min(1, "Order at least 1.")
      .max(MAX_QUANTITY, `Order up to ${MAX_QUANTITY} at a time.`),
  }),
  permission: "any-member",
  feature: FEATURE,
  once: (input) => input,
  run: async ({ tx, actor, input }) => {
    const id = input.id ?? randomUUID();
    const placed = async () => {
      const [order] = await tx
        .select({ id: storeOrders.id, number: storeOrders.number })
        .from(storeOrders)
        .where(
          and(eq(storeOrders.id, id), eq(storeOrders.memberId, actor.memberId)),
        );
      return order && { ...order, itemName: "", created: false };
    };
    const again = await placed();
    if (again) return again;
    const [item] = await tx
      .select({ id: storeItems.id, name: storeItems.name })
      .from(storeItems)
      .where(
        and(eq(storeItems.id, input.itemId), eq(storeItems.hidden, false)),
      );
    if (!item) throw new NotFound("That item");
    const [size] = await tx
      .select({ priceCents: storeItemSizes.priceCents })
      .from(storeItemSizes)
      .where(
        and(
          eq(storeItemSizes.itemId, item.id),
          eq(storeItemSizes.size, input.size),
        ),
      );
    if (!size) throw new InvalidInput("size", CHOOSE_SIZE);
    const [order] = await tx
      .insert(storeOrders)
      .values({
        id,
        memberId: actor.memberId,
        itemId: item.id,
        itemName: item.name,
        size: input.size,
        quantity: input.quantity,
        totalCents: size.priceCents * input.quantity,
      })
      .onConflictDoNothing()
      .returning({ id: storeOrders.id, number: storeOrders.number });
    if (order) return { ...order, itemName: item.name, created: true };
    // Two submits at once: the other one made the order.
    const first = await placed();
    if (!first) throw new NotFound("That order");
    return first;
  },
  audit: (_input, order) =>
    order.created
      ? {
          summary: "Placed a store order",
          recordType: "store-order",
          recordId: order.id,
          recordName: `Order ${order.number}: ${order.itemName}`,
        }
      : null,
});

const ordersInput = z.object({
  orderIds: z.array(z.uuid()).min(1).max(200),
});

/** The orders, locked, or refused as gone when any of them is. */
async function lockOrders(tx: Database, orderIds: string[]) {
  const ids = [...new Set(orderIds)];
  const rows = await tx
    .select()
    .from(storeOrders)
    .where(inArray(storeOrders.id, ids))
    .for("update");
  if (rows.length !== ids.length) throw new NotFound("That order");
  return rows;
}

type Marked = { id: string; number: number; itemName: string };

function markedAudit(summary: string) {
  return (_input: unknown, marked: Marked[]) =>
    marked.length
      ? marked.map((o) => ({
          summary,
          recordType: "store-order",
          recordId: o.id,
          recordName: `Order ${o.number}: ${o.itemName}`,
        }))
      : null;
}

const paidKey = (orderId: string) => `store-order-paid:${orderId}`;

/**
 * Marks unpaid orders paid and tells each member. Orders already paid are
 * left as they are; one already picked up is refused.
 */
async function markPaid(tx: Database, orderIds: string[]): Promise<Marked[]> {
  const orders = await lockOrders(tx, orderIds);
  if (orders.some((o) => o.status === "picked-up")) {
    // Placeholder copy, not yet worded by the designer.
    throw new InvalidInput("", "That order is already picked up.");
  }
  const marked: Marked[] = [];
  for (const o of orders.filter((o) => o.status === "not-paid")) {
    await tx
      .update(storeOrders)
      .set({ status: "paid", paidAt: now() })
      .where(eq(storeOrders.id, o.id));
    await sendNotification(tx, {
      key: paidKey(o.id),
      memberId: o.memberId,
      category: "money",
      kind: "store-order-paid",
      icon: "shopping-bag",
      text: [
        { text: "Your order of " },
        { text: itemAndSize(o.itemName, o.size), bold: true },
        { text: ` (${money(o.totalCents)}) is marked paid.` },
      ],
      href: `/store/orders/${o.id}`,
      email: { subject: "Your store order is paid" },
    });
    marked.push(o);
  }
  return marked;
}

/**
 * Marks paid orders picked up. Orders already picked up are left as they
 * are; an unpaid one is refused.
 */
async function markPickedUp(
  tx: Database,
  orderIds: string[],
): Promise<Marked[]> {
  const orders = await lockOrders(tx, orderIds);
  if (orders.some((o) => o.status === "not-paid")) {
    // Placeholder copy, not yet worded by the designer.
    throw new InvalidInput("", "Mark the order paid first.");
  }
  const marked = orders.filter((o) => o.status === "paid");
  if (marked.length) {
    await tx
      .update(storeOrders)
      .set({ status: "picked-up", pickedUpAt: now() })
      .where(
        inArray(
          storeOrders.id,
          marked.map((o) => o.id),
        ),
      );
  }
  return marked;
}

export const markOrderPaid = defineAction({
  name: "store.mark-paid",
  input: z.object({ orderId: z.uuid() }),
  permission: MANAGER,
  feature: FEATURE,
  run: ({ tx, input }) => markPaid(tx, [input.orderId]),
  audit: markedAudit("Marked a store order paid"),
});

export const markOrdersPaid = defineAction({
  name: "store.mark-paid",
  input: ordersInput,
  permission: MANAGER,
  feature: FEATURE,
  run: ({ tx, input }) => markPaid(tx, input.orderIds),
  audit: markedAudit("Marked a store order paid"),
});

export const markOrderPickedUp = defineAction({
  name: "store.mark-picked-up",
  input: z.object({ orderId: z.uuid() }),
  permission: MANAGER,
  feature: FEATURE,
  run: ({ tx, input }) => markPickedUp(tx, [input.orderId]),
  audit: markedAudit("Marked a store order picked up"),
});

export const markOrdersPickedUp = defineAction({
  name: "store.mark-picked-up",
  input: ordersInput,
  permission: MANAGER,
  feature: FEATURE,
  run: ({ tx, input }) => markPickedUp(tx, input.orderIds),
  audit: markedAudit("Marked a store order picked up"),
});

/**
 * Undoes marking orders paid: they're unpaid again, and the member's
 * notification goes, with its email if it hasn't been sent yet.
 */
export const markOrdersNotPaid = defineAction({
  name: "store.mark-not-paid",
  input: ordersInput,
  permission: MANAGER,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const orders = await lockOrders(tx, input.orderIds);
    const marked = orders.filter((o) => o.status === "paid");
    if (marked.length) {
      await tx
        .update(storeOrders)
        .set({ status: "not-paid", paidAt: null })
        .where(
          inArray(
            storeOrders.id,
            marked.map((o) => o.id),
          ),
        );
      await tx.delete(notifications).where(
        inArray(
          notifications.key,
          marked.map((o) => paidKey(o.id)),
        ),
      );
    }
    return marked;
  },
  audit: markedAudit("Marked a store order not paid"),
});

/** Undoes marking orders picked up: they're paid and waiting again. */
export const markOrdersNotPickedUp = defineAction({
  name: "store.mark-not-picked-up",
  input: ordersInput,
  permission: MANAGER,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const orders = await lockOrders(tx, input.orderIds);
    const marked = orders.filter((o) => o.status === "picked-up");
    if (marked.length) {
      await tx
        .update(storeOrders)
        .set({ status: "paid", pickedUpAt: null })
        .where(
          inArray(
            storeOrders.id,
            marked.map((o) => o.id),
          ),
        );
    }
    return marked;
  },
  audit: markedAudit("Marked a store order not picked up"),
});

/**
 * Cancels an order that isn't marked paid yet, which removes it: a member
 * cancels their own, and the store manager anyone's. Someone else's order
 * looks like it doesn't exist to a member.
 */
export const cancelOrder = defineAction({
  name: "store.cancel-order",
  input: z.object({ id: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const [order] = await tx
      .select()
      .from(storeOrders)
      .where(eq(storeOrders.id, input.id))
      .for("update");
    const allowed =
      order &&
      (order.memberId === actor.memberId ||
        can(await loadAccess(tx, actor.memberId), MANAGER));
    if (!allowed) throw new NotFound("That order");
    if (order.status !== "not-paid") {
      throw new InvalidInput(
        "",
        `Order ${order.number} is already paid, so it can't be cancelled.`,
      );
    }
    await tx.delete(storeOrders).where(eq(storeOrders.id, order.id));
    return order;
  },
  audit: (_input, order) => ({
    summary: "Cancelled a store order",
    recordType: "store-order",
    recordId: order.id,
    recordName: `Order ${order.number}: ${order.itemName}`,
  }),
});

/**
 * Sets the chapter's Venmo account, which members pay store orders to, or
 * clears it with null. Members then pay the Treasurer the way the chapter asks.
 */
export const setVenmoAccount = defineAction({
  name: "store.set-venmo-account",
  input: z.object({
    // Venmo usernames are 5 to 30 letters, numbers, hyphens and underscores.
    venmoAccount: z
      .string()
      .trim()
      .regex(
        /^@[A-Za-z0-9_-]{5,30}$/,
        // Placeholder copy, not yet worded by the designer.
        "Enter the Venmo account, starting with @.",
      )
      .nullable(),
  }),
  permission: "change-chapter-settings",
  run: async ({ tx, actor, input: { venmoAccount } }) => {
    // Dues and the store both pay by it, so either switch opens it.
    if (!(await setsVenmo(tx, await loadAccess(tx, actor.memberId)))) {
      throw new NotFound("That setting");
    }
    if (venmoAccount) {
      await tx
        .insert(chapterSettings)
        .values({ name: VENMO_ACCOUNT, value: venmoAccount })
        .onConflictDoUpdate({
          target: chapterSettings.name,
          set: { value: venmoAccount },
        });
    } else {
      await tx
        .delete(chapterSettings)
        .where(eq(chapterSettings.name, VENMO_ACCOUNT));
    }
    return { cleared: !venmoAccount };
  },
  // Never the account itself.
  audit: (_input, { cleared }) => ({
    summary: cleared
      ? "Removed the chapter's Venmo account"
      : "Changed the chapter's Venmo account",
    recordType: "chapter-settings",
    recordId: "chapter",
    recordName: "Chapter settings",
  }),
});
