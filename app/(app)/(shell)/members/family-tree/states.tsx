"use client";

import { Page } from "@/app/(app)/_shell/page-frame";
import { SkeletonRows } from "@/components/ui/skeleton";

export function TreeLoading({
  title = "Family tree",
  width = "full",
}: {
  title?: string;
  width?: "full" | "list";
}) {
  return (
    <Page title={title} width={width}>
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <SkeletonRows />
      </div>
    </Page>
  );
}
