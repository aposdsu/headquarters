"use client";

import { AppFailed } from "@/components/app-failed";

// The frame around HQ's pages failed, or a page outside it (signing in,
// checking in, a new member's first steps) did.
export default function HQFailed({ error }: { error: unknown }) {
  return <AppFailed error={error} />;
}
