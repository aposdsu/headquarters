import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { Page } from "../../../_shell/page-frame";

// Requirements while it loads: each section's title and a box of 3 skeleton
// rows.
export default function RequirementsLoading() {
  return (
    <Page title="Requirements" width="full">
      <div className="grid items-start gap-6 lg:grid-cols-2">
        {["Progress", "Tasks"].map((title) => (
          <section key={title} aria-busy>
            <h2 className={`mb-2 ${TYPE.sectionTitle}`}>{title}</h2>
            <div className="overflow-hidden rounded-md border border-border-default bg-canvas">
              <SkeletonRows />
            </div>
          </section>
        ))}
      </div>
    </Page>
  );
}
