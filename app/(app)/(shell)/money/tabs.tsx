"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { opening } from "./totals";

// The Money page's tabs, kept in the address (?tab=) so a tab can be shared
// and survives a reload. With one tab, there's no tab row.

export type MoneyTab = "who-owes" | "dues-and-fees" | "ledger" | "budgets";

export function MoneyTabs({
  tabs,
  value,
}: {
  tabs: { value: MoneyTab; label: string; count?: number }[];
  value: MoneyTab;
}) {
  const router = useRouter();
  const params = useSearchParams();
  // It has opened, so the next visit to Money starts from the first tab again.
  useEffect(() => {
    opening.tab = null;
  }, [value]);
  if (tabs.length < 2) return null;
  return (
    <UnderlineTabs
      label="Money"
      tabs={tabs}
      value={value}
      onChange={(tab) => {
        opening.tab = tab;
        const next = new URLSearchParams(params);
        // Budgets has an address of its own; the other tabs are Money's.
        if (tab === "who-owes" || tab === "budgets") next.delete("tab");
        else next.set("tab", tab);
        const at = tab === "budgets" ? "/money/budgets" : "/money";
        const query = next.toString();
        router.replace(query ? `${at}?${query}` : at, { scroll: false });
      }}
      className="mb-4 border-b border-border-default max-md:-mx-4 max-md:px-4"
    />
  );
}
