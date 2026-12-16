"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { UnderlineTabs } from "@/components/ui/underline-tabs";

// One requirement's tabs, kept in the address (?tab=) so a tab can be shared
// and survives a reload. Progress and Credit join Required amounts once
// progress and credit are shown.

export const TABS = [
  { value: "required-amounts", label: "Required amounts" },
] as const;

export type TabValue = (typeof TABS)[number]["value"];

export function RequirementTabs({ value }: { value: TabValue }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  return (
    <UnderlineTabs
      label="Requirement"
      tabs={TABS}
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
