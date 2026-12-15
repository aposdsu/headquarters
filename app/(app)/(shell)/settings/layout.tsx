import type { ReactNode } from "react";
import { SettingsFrame } from "./frame";
import { loadSettingsGroups } from "./groups";

// Settings (DESIGN.md › Member settings › One Settings page): the member's
// own groups (You) above the chapter's. More You groups join with their
// tickets.
export const instant = false;
export default async function SettingsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <SettingsFrame groups={await loadSettingsGroups()}>
      {children}
    </SettingsFrame>
  );
}
