import { ShoppingBag } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import {
  countOrders,
  listMyOrders,
  listOrders,
  listStoreItems,
  runsStore,
} from "@/server/store";
import { Page } from "../../_shell/page-frame";
import { ItemGrid, YourOrders } from "./parts";
import { OrdersTable, type Show } from "./orders-table";
import { StoreTabs } from "./tabs";

// The store: the member's own orders, then the items. The store manager also has
// "New item" and the Orders tab, where orders are marked paid and picked up.
export const instant = false;

type Props = {
  // order: one order's id, as a member's money account links to it.
  searchParams: Promise<{ tab?: string; show?: string; order?: string }>;
};

const SHOWS: readonly Show[] = ["not-paid", "paid", "picked-up", "all"];

export default async function StorePage({ searchParams }: Props) {
  await requireFeature("store");
  const access = await getRequestAccess();
  if (!access) return null;
  const actor = { memberId: access.memberId };
  const db = getDb();
  const treasurer = runsStore(access);
  const { tab: askedTab, show: askedShow, order } = await searchParams;
  const tab = treasurer && askedTab === "orders" ? "orders" : "items";
  const [items, mine, counts] = await Promise.all([
    listStoreItems(db, actor),
    listMyOrders(db, actor),
    countOrders(db, actor),
  ]);
  const newItem = treasurer && (
    <Link href="/store/new" className={buttonClass("primary")}>
      New item
    </Link>
  );

  let body;
  if (tab === "orders") {
    const show = order
      ? "all"
      : (SHOWS.find((s) => s === askedShow) ?? "not-paid");
    const [orders, { timeZone }] = await Promise.all([
      listOrders(db, actor, { status: show === "all" ? undefined : show }),
      getChapterSettings(db),
    ]);
    const rows = orders
      .filter((o) => !order || o.id === order)
      .map((o) => ({
        id: o.id,
        number: o.number,
        memberName: o.memberName,
        itemName: o.itemName,
        size: o.size,
        totalCents: o.totalCents,
        status: o.status,
        ordered: formatChapterTime(o.orderedAt, timeZone, "MMM d"),
      }));
    body = <OrdersTable orders={rows} show={show} counts={counts} />;
  } else if (items.length === 0) {
    body = (
      <>
        {mine.length > 0 && (
          <div className="mb-4">
            <YourOrders orders={mine} />
          </div>
        )}
        <section className="flex flex-col items-center gap-2 rounded-md border border-border-default bg-canvas p-8 text-center">
          <ShoppingBag aria-hidden className="size-6 text-fg-muted" />
          <h2 className={TYPE.sectionTitle}>Nothing in the store yet.</h2>
        </section>
      </>
    );
  } else {
    body = (
      <div className="flex flex-col gap-4">
        {mine.length > 0 && <YourOrders orders={mine} />}
        <ItemGrid items={items} />
      </div>
    );
  }

  return (
    <Page title="Store" width={treasurer ? "full" : "list"} actions={newItem}>
      {treasurer && (
        <StoreTabs
          value={tab}
          items={items.length}
          orders={counts["not-paid"]}
        />
      )}
      {body}
    </Page>
  );
}
