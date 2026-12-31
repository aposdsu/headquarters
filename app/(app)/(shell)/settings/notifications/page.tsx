import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadChoices, shownKinds } from "@/server/notifications/preferences";
import { loadPushSetup } from "@/server/notifications/push-setup";
import { getRequestAccess } from "@/server/request";
import { appName, getChapterSettings } from "@/server/chapter-settings";
import { NotificationChoices } from "./choices";

// Settings › You › Notifications, behind `notifications`.
export const instant = false;

type Props = {
  /** A notification's row menu sends its kind, to open at that row. */
  searchParams?: Promise<{ kind?: string }>;
};

export default async function NotificationSettingsPage({
  searchParams,
}: Props) {
  await requireFeature("notifications");
  const access = await getRequestAccess();
  if (!access) return null;
  const db = getDb();
  const [settings, choices, kinds, push, { kind } = {}] = await Promise.all([
    getChapterSettings(db),
    loadChoices(db, access.memberId),
    shownKinds(db, access),
    loadPushSetup(db, access),
    searchParams,
  ]);
  return (
    <NotificationChoices
      appName={appName(settings)}
      choices={choices}
      kinds={kinds}
      opened={kind}
      push={push}
    />
  );
}
