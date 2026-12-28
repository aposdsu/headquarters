import type { ReactNode } from "react";
import { requireSystemPage } from "@/server/system-page-access";
import { DraftsKept } from "./drafts";

// The list and each feature's own page share what isn't saved yet.
export default async function FeatureSwitchesLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireSystemPage("/system/feature-switches");
  return <DraftsKept>{children}</DraftsKept>;
}
