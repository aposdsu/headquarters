import { requireFeature } from "@/server/features/page";
import { CustomReports } from "../custom-reports";

// Custom reports: the ready-made reports and the saved ones.
export const instant = false;

type Props = { searchParams: Promise<{ term?: string }> };

export default async function CustomReportsPage({ searchParams }: Props) {
  await requireFeature("reports");
  await requireFeature("report-builder");
  return <CustomReports term={(await searchParams).term} />;
}
