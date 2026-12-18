import { notFound } from "next/navigation";
import { z } from "zod";
import { ReportView } from "../_builder/open";

// A saved report, opened with current data.
export const instant = false;

export default async function SavedReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return <ReportView id={id} />;
}
