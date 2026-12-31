"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { UnderlineTabs } from "@/components/ui/underline-tabs";

// The store manager's tabs, kept in the address (?tab=orders) so a tab
// survives a reload and the back button.

export type StoreTab = "items" | "orders";

export function StoreTabs({
  value,
  items,
  orders,
}: {
  value: StoreTab;
  items: number;
  orders: number;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  return (
    <UnderlineTabs
      label="Store"
      tabs={[
        { value: "items", label: "Items", count: items },
        { value: "orders", label: "Orders", count: orders },
      ]}
      value={value}
      onChange={(tab) => {
        const next = new URLSearchParams(params);
        if (tab === "items") next.delete("tab");
        else next.set("tab", tab);
        next.delete("show");
        next.delete("order");
        const query = next.toString();
        router.replace(query ? `${path}?${query}` : path, { scroll: false });
      }}
      className="mb-4 border-b border-border-default max-md:-mx-4 max-md:px-4"
    />
  );
}
