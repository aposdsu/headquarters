"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { GiveRole } from "./give-role";

export type Tab = "grants" | "admins";

export function RolesTabs({
  tab,
  counts,
}: {
  tab: Tab;
  counts: Record<Tab, number>;
}) {
  const router = useRouter();
  return (
    <UnderlineTabs
      label="Role assignments"
      tabs={[
        { value: "grants", label: "Assignments", count: counts.grants },
        { value: "admins", label: "Admins", count: counts.admins },
      ]}
      value={tab}
      onChange={(v) =>
        router.push(v === "grants" ? "/roles" : `/roles?tab=${v}`)
      }
      className="mt-2 border-b border-border-default max-md:-mx-4 max-md:px-4"
    />
  );
}

/** "Assign a role" in the Assignments tab's header, green on tablet and desktop, full width on phones. */
export function GiveRoleButton({
  variant,
  className,
}: {
  variant: "primary" | "default";
  className?: string;
}) {
  return (
    <GiveRole>
      {(open) => (
        <Button variant={variant} onClick={open} className={className}>
          Assign a role
        </Button>
      )}
    </GiveRole>
  );
}
