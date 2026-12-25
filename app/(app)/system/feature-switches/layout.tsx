import type { ReactNode } from "react";
import { DraftsKept } from "./drafts";

// The list and each feature's own page share what isn't saved yet.
export default function FeatureSwitchesLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <DraftsKept>{children}</DraftsKept>;
}
