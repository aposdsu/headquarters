import { notFound } from "next/navigation";
import { isFeature } from "@/server/features/list";
import { requireSystemPage } from "@/server/system-page-access";
import { SwitchBoard } from "../board";
import { loadBoard } from "../board-data";

// One feature's address: its own page on tablets and phones, and the list
// with it chosen on desktop.
export const instant = false;

export default async function SwitchPage({
  params,
}: PageProps<"/system/feature-switches/[name]">) {
  await requireSystemPage("/system/feature-switches/[name]");
  const { name } = await params;
  if (!isFeature(name)) notFound();
  return <SwitchBoard board={await loadBoard()} name={name} />;
}
