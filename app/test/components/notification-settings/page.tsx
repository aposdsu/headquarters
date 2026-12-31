import { notFound } from "next/navigation";
import { connection } from "next/server";
import { NotificationChoices } from "@/app/(app)/(shell)/settings/notifications/choices";
import { SETTING_KINDS, type Choices } from "@/server/notifications/kinds";

// Test-only: the notification settings table at its starting values, for the
// screenshot tests in tests/screenshots/. It has no shell, so the phone's
// fixed tab bar doesn't show through the picture. Like ../page.tsx, only
// served when APP_TEST_PAGES=1.

const CHOICES = Object.fromEntries(
  SETTING_KINDS.map((k) => [k.id, { push: k.push, email: k.email }]),
) as Choices;

export const instant = false;
export default async function NotificationSettingsExamplePage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main
      data-testid="notification-choices"
      className="mx-auto w-full max-w-[640px] p-4"
    >
      <NotificationChoices
        appName="APO App"
        choices={CHOICES}
        kinds={SETTING_KINDS.map((k) => k.id)}
        push={null}
      />
    </main>
  );
}
