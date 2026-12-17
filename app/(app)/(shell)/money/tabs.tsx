"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { UnderlineTabs } from "@/components/ui/underline-tabs";

// The Money page's tabs, kept in the address (?tab=) so a tab can be shared
// and survives a reload. With one tab, there's no tab row.

export type MoneyTab = "who-owes" | "dues-and-fees" | "ledger";

export function MoneyTabs({
  tabs,
  value,
}: {
  tabs: { value: MoneyTab; label: string; count?: number }[];
  value: MoneyTab;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  if (tabs.length < 2) return null;
  return (
    <UnderlineTabs
      label="Money"
      tabs={tabs}
      value={value}
      onChange={(tab) => {
        const next = new URLSearchParams(params);
        if (tab === "who-owes") next.delete("tab");
        else next.set("tab", tab);
        const query = next.toString();
        router.replace(query ? `${path}?${query}` : path, { scroll: false });
      }}
      className="mb-4 border-b border-border-default max-md:-mx-4 max-md:px-4"
    />
  );
}
