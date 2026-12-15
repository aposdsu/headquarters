"use client";

import { Page } from "@/app/(app)/_shell/page-frame";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { SkeletonRows } from "@/components/ui/skeleton";

// The member pages' loading and failed states (DESIGN.md › Loading and
// Error states): skeletons in the shape of what's coming, and the page
// failed flash with Try again, inside the shell so the menu still works.

const box = "overflow-hidden rounded-md border border-border-default bg-canvas";

/** Members: the table's header row and 5 skeleton rows. */
export function MembersLoading() {
  return (
    <Page title="Members" width="list">
      <div aria-busy className={box}>
        <div className="h-9 border-b border-border-default bg-canvas-subtle" />
        <SkeletonRows widths={[60, 45, 70, 50, 65]} />
      </div>
    </Page>
  );
}

/** A profile: the avatar circle, the name and a box of 3 rows. */
export function ProfileLoading() {
  return (
    <Page title="Profile" width="list" titleInContent>
      <div aria-busy className="flex flex-col items-center gap-4">
        <div className="size-24 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none lg:size-32" />
        <div className="h-3 w-40 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none" />
        <div className={`${box} w-full`}>
          <SkeletonRows />
        </div>
      </div>
    </Page>
  );
}

/** A form page: a box of 3 rows under its title. */
export function FormLoading({ title }: { title: string }) {
  return (
    <Page title={title} width="form">
      <div aria-busy className={box}>
        <SkeletonRows />
      </div>
    </Page>
  );
}

/** The page failed to load or hit a bug: the danger flash with Try again. */
export function PageFailed({
  title,
  retry,
}: {
  title: string;
  retry: () => void;
}) {
  return (
    <Page title={title} width="list">
      <Flash
        variant="danger"
        action={
          <button type="button" onClick={retry} className={buttonClass()}>
            Try again
          </button>
        }
      >
        HQ couldn&rsquo;t load this page. Check your connection and try again.
      </Flash>
    </Page>
  );
}
