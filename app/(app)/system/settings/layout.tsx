import { connection } from "next/server";
import type { ReactNode } from "react";
import { twoStepSummary } from "@/lib/two-step";
import { getDb } from "@/server/db";
import { getTwoStepSettings } from "@/server/two-step";
import { SettingsFrame, type FrameGroup } from "../../(shell)/settings/frame";

// The system admin's Settings, laid out as a member's: phones list the
// groups, tablet and desktop show the sub-navigation beside the group.
// Alerts and Uploads come with their own features.

export async function systemSettingsGroups(): Promise<FrameGroup[]> {
  // Read when the page is served, not when it is built.
  await connection();
  return [
    {
      slug: "two-step",
      label: "Two-step sign-in",
      href: "/system/settings/two-step",
      icon: "key-round",
      summary: twoStepSummary(await getTwoStepSettings(getDb())),
    },
  ];
}

export const instant = false;
export default async function SystemSettingsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <SettingsFrame groups={await systemSettingsGroups()}>
      {children}
    </SettingsFrame>
  );
}
