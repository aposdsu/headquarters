import { SearchField } from "@/components/ui/search-field";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

const box = "overflow-hidden rounded-md border border-border-default bg-canvas";

function Area() {
  return (
    <div className={box}>
      <div className="h-12 border-b border-border-default bg-canvas-subtle" />
      <div className="md:hidden">
        <SkeletonRows widths={[60, 45, 70]} />
      </div>
      <div className="max-md:hidden">
        <SkeletonRows widths={[60, 45, 70, 50, 65]} />
      </div>
    </div>
  );
}

/** The list while it loads: the totals box and two areas' boxes. */
export function BoardSkeleton() {
  return (
    <Page title="Feature switches" width="full">
      <div
        aria-busy
        className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_var(--side-column)] lg:gap-x-6"
      >
        <div className={`${box} lg:col-start-2 lg:row-start-1`}>
          <div className="h-12 border-b border-border-default bg-canvas-subtle" />
          <SkeletonRows widths={[50, 60, 40, 70]} />
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-1">
          <SearchField
            label="Search features"
            disabled
            className="w-full md:max-w-[420px]"
          />
          <Area />
          <Area />
        </div>
      </div>
    </Page>
  );
}

/** A feature's own page while it loads: who sees it, then its history. */
export function FeaturePageSkeleton() {
  return (
    <Page title="Feature switches" width="form">
      <div aria-busy className="flex flex-col gap-4">
        <div className={box}>
          <div className="h-12 border-b border-border-default bg-canvas-subtle" />
          <SkeletonRows widths={[40, 55, 45]} />
        </div>
        <div className={box}>
          <div className="h-12 border-b border-border-default bg-canvas-subtle" />
          <SkeletonRows widths={[70, 60, 65]} />
        </div>
      </div>
    </Page>
  );
}

/**
 * A feature's address while it loads: on a computer it's the list with the
 * feature chosen; on tablets and phones, the feature's own page.
 */
export function FeatureAddressSkeleton() {
  return (
    <>
      <div className="max-lg:hidden">
        <BoardSkeleton />
      </div>
      <div className="lg:hidden">
        <FeaturePageSkeleton />
      </div>
    </>
  );
}
