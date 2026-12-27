import { connection } from "next/server";
import type { ReactNode } from "react";
import { alertsSummary } from "@/lib/alerts";
import { twoStepSummary } from "@/lib/two-step";
import { appName, getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { savedGroupLimit } from "@/server/messages/chats";
import { getAlertSettings, shownMeters } from "@/server/meter-alerts";
import { getUploadSettings } from "@/server/storage/files";
import { requestVisit, requireSystemPage } from "@/server/system-page-access";
import { getTwoStepSettings } from "@/server/two-step";
import { SettingsFrame, type FrameGroup } from "../../(shell)/settings/frame";

// The system admin's Settings, laid out as a member's: phones list the
// groups, tablet and desktop show the sub-navigation beside the group.

export async function systemSettingsGroups(): Promise<FrameGroup[]> {
  // Read when the page is served, not when it is built.
  await connection();
  const db = getDb();
  const [visit, settings, alerts, meters, uploads, twoStep, mostPeople] =
    await Promise.all([
      requestVisit(),
      getChapterSettings(db),
      getAlertSettings(db),
      shownMeters(db),
      getUploadSettings(db),
      getTwoStepSettings(db),
      savedGroupLimit(db),
    ]);
  const theApp = "The app" as const;
  return [
    {
      slug: "account",
      section: "You",
      label: "Your account",
      href: "/system/settings/account",
      icon: "user",
      // Two-step sign-in is always on for a system admin who got this far.
      summary: `${visit.name} · two-step sign-in on`,
    },
    {
      slug: "name-and-logo",
      section: theApp,
      label: "Name and logo",
      href: "/system/settings/name-and-logo",
      icon: "image",
      summary: `${appName(settings)} · ${settings.logoFileKey ? "your logo" : "the letter mark"}`,
    },
    {
      slug: "alerts",
      section: theApp,
      label: "Alerts",
      href: "/system/settings/alerts",
      icon: "bell",
      summary: alertsSummary(alerts, meters),
    },
    {
      slug: "uploads",
      section: theApp,
      label: "Uploads",
      href: "/system/settings/uploads",
      icon: "upload",
      summary: `Photos ${uploads.photo.quality}, graphics ${uploads.graphic.quality}`,
    },
    {
      slug: "two-step",
      section: theApp,
      label: "Two-step sign-in",
      href: "/system/settings/two-step",
      icon: "key-round",
      summary: twoStepSummary(twoStep),
    },
    // Only while Messages is on for anyone, as its meter is.
    ...(meters.includes("messages")
      ? [
          {
            slug: "messages",
            section: theApp,
            label: "Messages",
            href: "/system/settings/messages",
            icon: "message-square" as const,
            summary: `Groups up to ${mostPeople === null ? "everyone" : `${mostPeople} people`}`,
          },
        ]
      : []),
  ];
}

export const instant = false;
export default async function SystemSettingsLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireSystemPage("/system/settings");
  return (
    <SettingsFrame groups={await systemSettingsGroups()}>
      {children}
    </SettingsFrame>
  );
}
