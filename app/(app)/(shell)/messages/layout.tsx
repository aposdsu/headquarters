import type { ReactNode } from "react";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { messagesService } from "@/server/messages/service";
import { loadPushSetup } from "@/server/notifications/push-setup";
import { can } from "@/server/permissions/check";
import { getPreference } from "@/server/preferences";
import { getRequestAccess } from "@/server/request";
import { EventsOffered } from "./event-cards/offered";
import { LiveMessages } from "./live";
import { MadeUpMessages } from "./made-up";

// Messages stays on screen as the address moves between the list and a chat, so
// it keeps one connection. The pages under it are only addresses.
export const instant = false;

export default async function MessagesLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireFeature("messages");
  const access = await getRequestAccess();
  if (!access) return null;
  const db = getDb();
  const [{ timeZone }, events, asked] = await Promise.all([
    getChapterSettings(db),
    isOn(db, "events", access),
    getPreference(db, access, "messages-push-asked"),
  ]);
  const pushSetup = asked ? null : await loadPushSetup(db, access);
  return (
    <>
      <EventsOffered on={events} />
      {messagesService() ? (
        <LiveMessages
          me={access.memberId}
          managesChats={can(access, "manage-chapter-chats")}
          pushSetup={pushSetup}
          timeZone={timeZone}
        />
      ) : (
        <MadeUpMessages timeZone={timeZone} />
      )}
      {children}
    </>
  );
}
