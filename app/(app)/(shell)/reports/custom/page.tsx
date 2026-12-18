import { requireFeature } from "@/server/features/page";
import { CustomReports } from "../custom-reports";

// Custom reports: the ready-made reports and the saved ones.
export const instant = false;

export default async function CustomReportsPage() {
  await requireFeature("reports");
  await requireFeature("report-builder");
  return <CustomReports />;
}
