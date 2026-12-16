"use client";

import { Page } from "@/app/(app)/_shell/page-frame";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { SkeletonRows } from "@/components/ui/skeleton";

export function TreeLoading({ title = "Family tree" }: { title?: string }) {
  return (
    <Page title={title} width="list">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <SkeletonRows />
      </div>
    </Page>
  );
}

export function TreeFailed({ retry }: { retry: () => void }) {
  return (
    <Page title="Family tree" width="list">
      <Flash
        variant="danger"
        action={
          <button type="button" onClick={retry} className={buttonClass()}>
            Try again
          </button>
        }
      >
        Couldn&rsquo;t load the family tree.
      </Flash>
    </Page>
  );
}
