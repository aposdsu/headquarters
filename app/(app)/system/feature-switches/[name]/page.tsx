import { notFound } from "next/navigation";
import { Suspense } from "react";
import { isFeature } from "@/server/features/list";
import { requireSystemPage } from "@/server/system-page-access";
import { SwitchBoard } from "../board";
import { loadBoard } from "../board-data";
import { FeatureAddressSkeleton } from "../board-skeleton";

// One feature's address: its own page on tablets and phones, and the list
// with it chosen on desktop.
export const instant = false;

async function LoadedBoard({ name }: { name: string }) {
  return <SwitchBoard board={await loadBoard()} name={name} />;
}

// A name that isn't a feature gets its 404 from a route rule before this page
// renders; the page streams under the system shell, so it can't set the status.
export default async function SwitchPage({
  params,
}: PageProps<"/system/feature-switches/[name]">) {
  await requireSystemPage("/system/feature-switches/[name]");
  const { name } = await params;
  if (!isFeature(name)) notFound();
  return (
    <Suspense fallback={<FeatureAddressSkeleton />}>
      <LoadedBoard name={name} />
    </Suspense>
  );
}
