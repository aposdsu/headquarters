import { Suspense } from "react";
import { requireSystemPage } from "@/server/system-page-access";
import { SwitchBoard } from "./board";
import { loadBoard } from "./board-data";
import { BoardSkeleton } from "./board-skeleton";

// Every feature still being built, with who sees it. The system layout lets
// in the system admin and the admins it gave this to.
export const instant = false;

async function LoadedBoard() {
  return <SwitchBoard board={await loadBoard()} />;
}

// The loading state is here rather than beside the page, so it doesn't wrap a
// feature's own address, which has to answer "not found" for a name that
// isn't a feature before anything streams.
export default async function FeatureSwitchesPage() {
  await requireSystemPage("/system/feature-switches");
  return (
    <Suspense fallback={<BoardSkeleton />}>
      <LoadedBoard />
    </Suspense>
  );
}
