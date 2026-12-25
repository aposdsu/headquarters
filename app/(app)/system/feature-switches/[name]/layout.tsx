import { notFound } from "next/navigation";
import { isFeature } from "@/server/features/list";
import { requireSystemPage } from "@/server/system-page-access";

// Checked here, above the page's loading state, so an address that isn't a
// feature answers "not found" before anything streams.
export default async function SwitchLayout({
  children,
  params,
}: LayoutProps<"/system/feature-switches/[name]">) {
  await requireSystemPage("/system/feature-switches/[name]");
  if (!isFeature((await params).name)) notFound();
  return children;
}
