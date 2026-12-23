import { Page } from "@/app/(app)/_shell/page-frame";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TotalsGrid } from "../money/totals";

// Overview's shape: the tabs' line, the term's box beside the requirements and
// who's behind. Nothing in here may wait, or it stays up without JavaScript.

function Shape({ widths }: { widths: number[] }) {
  return (
    <div className="overflow-hidden rounded-md border border-border-default bg-canvas">
      <div className="h-12 border-b border-border-default bg-canvas-subtle" />
      <SkeletonRows widths={widths} />
    </div>
  );
}

export default function ReportsLoading() {
  return (
    <Page title="Reports" width="full">
      <div aria-busy>
        <div className="mb-4 h-12 border-b border-border-default" />
        <TotalsGrid hidden={false} boxes={<Shape widths={[60, 70, 45, 65]} />}>
          <div className="flex flex-col gap-4">
            <Shape widths={[60, 45, 70, 50]} />
            <Shape widths={[50, 65, 45, 60, 55]} />
          </div>
        </TotalsGrid>
      </div>
    </Page>
  );
}
