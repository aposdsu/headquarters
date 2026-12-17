"use client";

import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/ui/button";

/** Loads the page's data again, for a box that failed to load. */
export function TryAgain() {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => router.refresh()}
      className={buttonClass()}
    >
      Try again
    </button>
  );
}
