import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Page } from "@/app/(app)/_shell/page-frame";
import { AppShell } from "@/app/(app)/_shell/shell";
import {
  CHAPTER_SETTING_DEFAULTS,
  onChapterColor,
} from "@/server/chapter-settings";
import { buildMenu } from "@/server/menu";

// Test-only: the signed-in shell with fixed data, for the screenshot
// tests in tests/screenshots/. It's a page of its own because the shell fills
// the screen. Like ../page.tsx, only served when APP_TEST_PAGES=1.

export const instant = false;
export default async function ShellExamplePage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  const color = CHAPTER_SETTING_DEFAULTS.color;
  return (
    <AppShell
      shell={{
        appName: "APO HQ",
        chapterColor: color,
        onChapterColor: onChapterColor(color),
        logoUrl: null,
        // An admin, so every group shows.
        menu: buildMenu({ isAdmin: true, can: () => true, isOn: () => true }),
        member: {
          name: "Avery Lin",
          initials: "AL",
          photoUrl: null,
          email: "avery.lin@example.test",
        },
        // No badge here; the notifications examples have one.
        notifications: { count: 0 },
        profileOn: true,
        bugReports: true,
        announcements: false,
        blog: false,
        testing: [],
        collapsed: false,
        googleWarning: null,
        banners: [],
        popups: [],
      }}
    >
      <Page title="Home" width="full" />
    </AppShell>
  );
}
