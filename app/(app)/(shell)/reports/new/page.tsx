import { READY_MADE, type ReadyMadeKey } from "@/lib/report-builder";
import { ReportView } from "../_builder/open";

// A new custom report, or a ready-made one to look through and copy.
export const instant = false;

export default async function NewReportPage({
  searchParams,
}: {
  searchParams: Promise<{ ready?: string }>;
}) {
  const { ready } = await searchParams;
  return (
    <ReportView
      ready={
        ready && Object.hasOwn(READY_MADE, ready)
          ? (ready as ReadyMadeKey)
          : undefined
      }
    />
  );
}
