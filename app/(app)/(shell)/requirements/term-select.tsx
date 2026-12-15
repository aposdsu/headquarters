"use client";

import { useRouter } from "next/navigation";
import { Select } from "@/components/ui/select";

// The list's "Term" select (DESIGN.md › Manage requirements › Term): the
// term is part of the address, so Back and shared links keep it.

export function TermSelect({
  value,
  terms,
}: {
  value: string;
  terms: { id: string; name: string; isCurrent: boolean }[];
}) {
  const router = useRouter();
  return (
    <Select
      id="term"
      aria-label="Term"
      value={value}
      onChange={(id) => {
        const term = terms.find((t) => t.id === id);
        router.push(
          term?.isCurrent ? "/requirements" : `/requirements?term=${id}`,
        );
      }}
      options={terms.map((t) => ({
        value: t.id,
        label: t.isCurrent ? `${t.name} (current)` : t.name,
      }))}
      className="md:w-[200px]"
    />
  );
}
