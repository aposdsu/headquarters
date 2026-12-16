import { notFound } from "next/navigation";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { requireFeature } from "@/server/features/page";
import { Page } from "../../_shell/page-frame";
import { MutedRow } from "../groups/parts";
import { ownProgress } from "../requirements/own-progress";
import {
  OWES_NOTHING,
  ProgressRows,
  ProgressSummary,
} from "../requirements/progress-rows";

// Requirements: everything a member owes the chapter this term. Its Progress
// section is here; Tasks joins it beside Progress on desktop once tasks are
// built.
export const instant = false;

export default async function RequirementsPage() {
  await requireFeature("requirements");
  const rows = await ownProgress();
  if (!rows) notFound();
  return (
    <Page title="Requirements" width="full">
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="progress-title">
          <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
            <h2 id="progress-title" className={TYPE.sectionTitle}>
              Progress
            </h2>
            <span className={cn("ml-auto text-fg-muted", TYPE.small)}>
              <ProgressSummary rows={rows} />
            </span>
          </div>
          <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
            {rows.length === 0 ? (
              <MutedRow>{OWES_NOTHING}</MutedRow>
            ) : (
              <ProgressRows rows={rows} own />
            )}
          </ul>
        </section>
      </div>
    </Page>
  );
}
