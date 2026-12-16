"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { UnderlineTabs } from "@/components/ui/underline-tabs";

// One requirement's tabs, kept in the address (?tab=) so a tab can be shared
// and survives a reload. Progress joins them once progress is shown.

export type TabValue = "credit" | "required-amounts";

export function RequirementTabs({
  tabs,
  value,
}: {
  tabs: { value: TabValue; label: string; count?: number }[];
  value: TabValue;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  return (
    <UnderlineTabs
      label="Requirement"
      tabs={tabs}
      value={value}
      onChange={(tab) => {
        const next = new URLSearchParams(params);
        next.set("tab", tab);
        router.replace(`${path}?${next}`, { scroll: false });
      }}
      className="mb-4 border-b border-border-default max-md:-mx-4 max-md:px-4"
    />
  );
}
