import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../../../_shell/page-frame";

// Carpools while it loads: 2 box skeletons.
export default function CarpoolsLoading() {
  return (
    <Page title="Carpools" width="list">
      <div aria-busy className="flex flex-col gap-4">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="overflow-hidden rounded-md border border-border-default bg-canvas"
          >
            <SkeletonRows widths={[50, 40]} />
          </div>
        ))}
      </div>
    </Page>
  );
}
