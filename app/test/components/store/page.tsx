import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ItemGrid, YourOrders } from "@/app/(app)/(shell)/store/parts";
import type { StoreItem, StoreOrder } from "@/server/store";

// Test-only: the store's item tiles and Your orders box, for the screenshot
// tests.
export const instant = false;

const item = (over: Partial<StoreItem>): StoreItem => ({
  id: "00000000-0000-4000-8000-000000000001",
  name: "Chapter hoodie",
  description: null,
  hidden: false,
  sizes: [
    { size: "S", priceCents: 3500 },
    { size: "XL", priceCents: 4000 },
  ],
  photoFileId: null,
  photoUrl: null,
  hasOrders: false,
  ...over,
});

const ITEMS = [
  item({}),
  item({
    id: "00000000-0000-4000-8000-000000000002",
    name: "Sticker pack",
    sizes: [{ size: "", priceCents: 500 }],
  }),
  item({
    id: "00000000-0000-4000-8000-000000000003",
    name: "Spring formal ticket",
    hidden: true,
    sizes: [{ size: "", priceCents: 2500 }],
  }),
];

const order = (over: Partial<StoreOrder>): StoreOrder => ({
  id: "00000000-0000-4000-8000-000000000011",
  number: 1001,
  memberId: "00000000-0000-4000-8000-000000000021",
  memberName: "Jordan Lee",
  itemId: ITEMS[0].id,
  itemName: "Chapter hoodie",
  size: "M",
  quantity: 1,
  totalCents: 3500,
  status: "not-paid",
  orderedAt: new Date("2027-03-02T18:00:00Z"),
  pickedUpAt: null,
  ...over,
});

const ORDERS = [
  order({}),
  order({
    id: "00000000-0000-4000-8000-000000000012",
    number: 1002,
    itemName: "Sticker pack",
    size: "",
    quantity: 2,
    totalCents: 1000,
    status: "paid",
  }),
  order({
    id: "00000000-0000-4000-8000-000000000013",
    number: 1003,
    status: "picked-up",
  }),
];

export default async function StoreExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Store components</h1>
      <section data-testid="store-items" aria-label="Item tiles">
        <ItemGrid items={ITEMS} />
      </section>
      <section data-testid="store-your-orders" aria-label="Your orders">
        <YourOrders orders={ORDERS} />
      </section>
    </main>
  );
}
