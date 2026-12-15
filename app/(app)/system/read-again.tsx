"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";

/** Reads the page's numbers again: the page reads only when opened or asked. */
export function ReadAgain({
  small,
  label = "Read again",
}: {
  small?: boolean;
  label?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant={small ? "default" : "invisible"}
      size="small"
      busy={pending}
      onClick={() => start(() => router.refresh())}
    >
      {pending ? "Reading…" : label}
    </Button>
  );
}
