import type { ReactNode } from "react";
import { SettingsFrame } from "./frame";
import { loadSettingsGroups } from "./groups";

// Settings: the member's own groups (You) above the chapter's.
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
