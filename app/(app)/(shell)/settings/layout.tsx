import type { ReactNode } from "react";
import { requireFeature } from "@/server/features/page";
import { SettingsFrame } from "./frame";
import { loadSettingsGroups } from "./groups";

// Settings (DESIGN.md › Member settings › One Settings page). Only the
// Chapter groups exist so far; the member's own groups (You) join above
// them with their tickets.
export const instant = false;
export default async function SettingsLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireFeature("chapter-setup");
  return (
    <SettingsFrame groups={await loadSettingsGroups()}>
      {children}
    </SettingsFrame>
  );
}
