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

// The checks come before the loading state starts the page streaming, so a
// name that isn't a feature still answers "not found".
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
