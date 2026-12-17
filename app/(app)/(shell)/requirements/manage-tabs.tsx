"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { UnderlineTabs } from "@/components/ui/underline-tabs";

// Manage requirements' tabs, Requirements and Tasks, kept in the address
// (?tab=) so a tab can be shared and survives a reload.

export type ManageTab = "requirements" | "tasks";

export function ManageTabs({
  requirements,
  tasks,
  value,
}: {
  requirements: number;
  tasks: number;
  value: ManageTab;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  return (
    <UnderlineTabs
      label="Manage requirements"
      tabs={[
        { value: "requirements", label: "Requirements", count: requirements },
        { value: "tasks", label: "Tasks", count: tasks },
      ]}
      value={value}
      onChange={(tab) => {
        const next = new URLSearchParams(params);
        if (tab === "tasks") next.set("tab", tab);
        else next.delete("tab");
        const query = next.toString();
        router.replace(query ? `${path}?${query}` : path, { scroll: false });
      }}
      className="mb-4 border-b border-border-default max-md:-mx-4 max-md:px-4"
    />
  );
}
