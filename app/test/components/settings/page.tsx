import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AppShell } from "@/app/(app)/_shell/shell";
import {
  SettingsFrame,
  SettingsList,
} from "@/app/(app)/(shell)/settings/frame";
import type { SettingsGroup } from "@/app/(app)/(shell)/settings/groups";
import { GeneralForm } from "@/app/(app)/(shell)/settings/chapter/general/general-form";
import { MenuSettingsView } from "@/app/(app)/(shell)/settings/chapter/menu/menu-settings";
import { otherTimeZones } from "@/lib/time-zones";
import { onChapterColor } from "@/server/chapter-settings";
import { buildMenu, menuPageGroups, type MenuSettings } from "@/server/menu";

// Test-only: Settings › Chapter (#66) inside the shell, with fixed data, for
// looking at the screens without a database. `?group=general` or
// `?group=menu`; with neither, the phone's list of groups. Like ../page.tsx,
// only served when APP_TEST_PAGES=1. Saving does nothing useful here.

const GROUPS: SettingsGroup[] = [
  {
    slug: "general",
    section: "Chapter",
    label: "General",
    href: "/test/components/settings?group=general",
    icon: "settings",
    summary: "APO HQ · Pacific time",
  },
  {
    slug: "menu",
    section: "Chapter",
    label: "Menu",
    href: "/test/components/settings?group=menu",
    icon: "panel-left",
    summary: "18 pages shown · 1 hidden · 2 links",
  },
];

const MENU: MenuSettings = {
  order: ["/owe", "/events"],
  hidden: ["/store"],
  links: [
    { id: "1", name: "Discord", url: "https://discord.gg/apo-sdsu-example" },
    {
      id: "2",
      name: "Chapter website",
      url: "https://www.example.org/a/long/address/that/gets/cut/short",
    },
  ],
};

export const instant = false;
export default async function SettingsExamplePage({
  searchParams,
}: PageProps<"/test/components/settings">) {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  const { group } = await searchParams;
  const color = "#003087";
  return (
    <AppShell
      shell={{
        appName: "APO HQ",
        chapterColor: color,
        onChapterColor: onChapterColor(color),
        logoUrl: null,
        menu: buildMenu(
          { isAdmin: true, can: () => true, isOn: () => true },
          MENU,
        ),
        member: {
          name: "Riley Nguyen",
          initials: "RN",
          email: "riley.nguyen@example.test",
        },
        notifications: null,
        collapsed: false,
      }}
    >
      <SettingsFrame groups={GROUPS}>
        {group === "general" ? (
          <GeneralForm
            saved={{
              name: "APO",
              timeZone: "America/Los_Angeles",
              color,
            }}
            logoUrl={null}
            otherZones={otherTimeZones("America/Los_Angeles")}
          />
        ) : group === "menu" ? (
          <MenuSettingsView
            groups={menuPageGroups(() => true, MENU)}
            links={MENU.links}
          />
        ) : (
          <SettingsList groups={GROUPS} />
        )}
      </SettingsFrame>
    </AppShell>
  );
}
