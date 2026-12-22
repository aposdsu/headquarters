import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadChoices, shownKinds } from "@/server/notifications/preferences";
import { loadPushSetup } from "@/server/notifications/push-setup";
import { getRequestAccess } from "@/server/request";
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
  const [choices, kinds, push, { kind } = {}] = await Promise.all([
    loadChoices(db, access.memberId),
    shownKinds(db, access),
    loadPushSetup(db, access),
    searchParams,
  ]);
  return (
    <NotificationChoices
      choices={choices}
      kinds={kinds}
      opened={kind}
      push={push}
    />
  );
}
