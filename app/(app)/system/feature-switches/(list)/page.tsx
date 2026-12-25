import { requireSystemPage } from "@/server/system-page-access";
import { SwitchBoard } from "../board";
import { loadBoard } from "../board-data";

// Every feature still being built, with who sees it. The system layout lets
// in the system admin and the admins it gave this to.
export const instant = false;

export default async function FeatureSwitchesPage() {
  await requireSystemPage("/system/feature-switches");
  return <SwitchBoard board={await loadBoard()} />;
}
