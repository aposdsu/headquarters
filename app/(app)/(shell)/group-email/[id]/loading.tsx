import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../../_shell/page-frame";
import { DetailGrid } from "../../groups/parts";

const BOX = "overflow-hidden rounded-md border border-border-default bg-canvas";

// An email's page while it loads, in its own two columns: a title bar and
// two boxes in the main column, and the facts box's 3 rows on the right.
export default function GroupEmailPageLoading() {
  return (
    <Page title="Group email" width="list" titleInContent>
      <div aria-busy>
        <DetailGrid
          head={
            <div className="h-3 w-40 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none" />
          }
          side={
            <div className={BOX}>
              <SkeletonRows />
            </div>
          }
          main={[0, 1].map((i) => (
            <div key={i} className={BOX}>
              <SkeletonRows widths={[50, 40]} />
            </div>
          ))}
        />
      </div>
    </Page>
  );
}
