import { Page } from "@/app/(app)/_shell/page-frame";
import { SkeletonRows } from "@/components/ui/skeleton";

export default function ProfilesLoading() {
  return (
    <Page title="Reports" width="full">
      <div aria-busy className="flex flex-col gap-4">
        {[
          [60, 45, 70, 50, 65],
          [50, 65],
        ].map((widths) => (
          <div
            key={widths.length}
            className="overflow-hidden rounded-md border border-border-default bg-canvas"
          >
            <div className="h-12 border-b border-border-default bg-canvas-subtle" />
            <SkeletonRows widths={widths} />
          </div>
        ))}
      </div>
    </Page>
  );
}
