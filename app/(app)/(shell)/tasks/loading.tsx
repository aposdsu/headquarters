import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { Page } from "../../_shell/page-frame";

// Requirements while it loads: the Progress title and a box of 3 skeleton rows.
export default function RequirementsLoading() {
  return (
    <Page title="Requirements" width="full">
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-busy>
          <h2 className={`mb-2 ${TYPE.sectionTitle}`}>Progress</h2>
          <div className="overflow-hidden rounded-md border border-border-default bg-canvas">
            <SkeletonRows />
          </div>
        </section>
      </div>
    </Page>
  );
}
