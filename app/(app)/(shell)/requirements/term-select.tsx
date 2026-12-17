"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Select } from "@/components/ui/select";

// The list's "Term" select: the term is part of the address, so Back and
// shared links keep it. Changing it keeps the tab.

export function TermSelect({
  value,
  terms,
}: {
  value: string;
  terms: { id: string; name: string; isCurrent: boolean }[];
}) {
  const router = useRouter();
  const tab = useSearchParams().get("tab");
  return (
    <Select
      id="term"
      aria-label="Term"
      value={value}
      onChange={(id) => {
        const term = terms.find((t) => t.id === id);
        const next = new URLSearchParams();
        if (tab) next.set("tab", tab);
        if (!term?.isCurrent) next.set("term", id);
        const query = next.toString();
        router.push(query ? `/requirements?${query}` : "/requirements");
      }}
      options={terms.map((t) => ({
        value: t.id,
        label: t.isCurrent ? `${t.name} (current)` : t.name,
      }))}
      className="md:w-[200px]"
    />
  );
}
