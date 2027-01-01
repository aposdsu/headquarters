import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AppShell } from "@/app/(app)/_shell/shell";
import {
  CHAPTER_SETTING_DEFAULTS,
  onChapterColor,
} from "@/server/chapter-settings";
import { buildMenu } from "@/server/menu";
import { NotificationExamples } from "./examples";

// Test-only: the bell and the notifications page's rows and Filter panel
// with fixed data, for the screenshot tests in tests/screenshots/.
// Like ../page.tsx, only served when APP_TEST_PAGES=1.

export const instant = false;
export default async function NotificationExamplesPage() {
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
        menu: buildMenu({ isAdmin: true, can: () => true, isOn: () => true }),
        member: {
          name: "Avery Lin",
          initials: "AL",
          photoUrl: null,
          email: "avery.lin@example.test",
        },
        notifications: { count: 3 },
        profileOn: true,
        bugReports: false,
        announcements: false,
        blog: false,
        testing: [],
        collapsed: false,
        googleWarning: null,
        banners: [],
        popups: [],
      }}
    >
      <NotificationExamples />
    </AppShell>
  );
}
