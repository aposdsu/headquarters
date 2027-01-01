"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/** "New role": green in the header on tablet and desktop, a full-width default button under the title on phones. */
export function NewRoleButton({
  variant,
  className,
}: {
  variant: "primary" | "default";
  className?: string;
}) {
  const router = useRouter();
  return (
    <Button
      variant={variant}
      onClick={() => router.push("/permissions/roles/new")}
      className={className}
    >
      New role
    </Button>
  );
}
