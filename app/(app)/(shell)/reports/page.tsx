import { requireFeature } from "@/server/features/page";
import { CustomReports } from "./custom-reports";

// Reports. Until the report card is built, it opens on Custom reports.
export const instant = false;

export default async function ReportsPage() {
  await requireFeature("reports");
  return <CustomReports />;
}
