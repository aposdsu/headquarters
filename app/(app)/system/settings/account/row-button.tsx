"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/** A Signing in row's small button, opening that row's form page. */
export function RowButton({ label, href }: { label: string; href: string }) {
  const router = useRouter();
  return (
    <Button size="small" onClick={() => router.push(href)}>
      {label}
    </Button>
  );
}
