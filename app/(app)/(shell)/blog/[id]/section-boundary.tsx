"use client";

import { catchError, type ErrorInfo } from "next/error";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";

/** Keeps the post readable when a section under it fails to load. */
export const SectionBoundary = catchError(function SectionFailed(
  { message }: { message: string },
  { retry }: ErrorInfo,
) {
  return (
    <Flash
      variant="danger"
      className="mt-6"
      action={<Button onClick={() => retry()}>Try again</Button>}
    >
      {message}
    </Flash>
  );
});
