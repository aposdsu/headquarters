import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Page } from "@/app/(app)/_shell/page-frame";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../settings/frame";

// Reports: the ready-made reports. The report card, the report builder and the
// saved reports join as their tickets are built.
export const instant = false;

export default async function ReportsPage() {
  await requireFeature("reports");
  const access = await getRequestAccess();
  if (!access || !can(access, "view-reports")) {
    return (
      <Page title="Reports" width="list">
        <NoPermission />
      </Page>
    );
  }
  return (
    <Page title="Reports" width="list">
      <section
        aria-labelledby="ready-made"
        className="overflow-hidden rounded-md border border-border-default"
      >
        <h2
          id="ready-made"
          className={cn(
            "border-b border-border-default bg-canvas-subtle px-4 py-3",
            TYPE.sectionTitle,
          )}
        >
          Ready-made
        </h2>
        <ul>
          <li className="border-b border-border-muted">
            <Link
              href="/reports/attendance"
              className="flex min-h-12 items-center gap-3 px-4 py-3 hover:bg-control-hover"
            >
              <span className="min-w-0 flex-1">
                <span className={cn("block", TYPE.itemTitle)}>
                  Attendance across events
                </span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  Who came to each event this term
                </span>
              </span>
              <ChevronRight aria-hidden className="size-4 text-fg-muted" />
            </Link>
          </li>
          <li>
            <Link
              href="/reports/progress"
              className="flex min-h-12 items-center gap-3 px-4 py-3 hover:bg-control-hover"
            >
              <span className="min-w-0 flex-1">
                <span className={cn("block", TYPE.itemTitle)}>
                  Member progress
                </span>
                {/* Placeholder copy, not yet worded by the designer. */}
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  Every member against every requirement this term.
                </span>
              </span>
              <ChevronRight aria-hidden className="size-4 text-fg-muted" />
            </Link>
          </li>
          <li className="border-t border-border-muted">
            <Link
              href="/reports/member-details"
              className="flex min-h-12 items-center gap-3 px-4 py-3 hover:bg-control-hover"
            >
              <span className="min-w-0 flex-1">
                <span className={cn("block", TYPE.itemTitle)}>
                  Member details
                </span>
                {/* Placeholder copy, not yet worded by the designer. */}
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  Every member, with the details you can see.
                </span>
              </span>
              <ChevronRight aria-hidden className="size-4 text-fg-muted" />
            </Link>
          </li>
        </ul>
      </section>
    </Page>
  );
}
