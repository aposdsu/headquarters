"use client";

import { RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** Reads the page's numbers again: the page reads only when opened or asked. */
export function ReadAgain({ label }: { label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      size="small"
      busy={pending}
      onClick={() => start(() => router.refresh())}
    >
      {pending ? "Reading…" : label}
    </Button>
  );
}

/**
 * "Refresh numbers": reads every number again, then says so. The time in the
 * line beside it changes with the answer, and that line is a live region, so
 * a screen reader hears the new time.
 */
export function RefreshNumbers() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const asked = useRef(false);
  useEffect(() => {
    if (pending || !asked.current) return;
    asked.current = false;
    toast.success("Usage numbers refreshed.");
  }, [pending]);
  return (
    <Button
      type="button"
      size="small"
      busy={pending}
      onClick={() => {
        asked.current = true;
        start(() => router.refresh());
      }}
    >
      {!pending && <RotateCcw aria-hidden />}
      {pending ? "Refreshing…" : "Refresh numbers"}
    </Button>
  );
}
