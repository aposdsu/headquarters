import type { ReactNode } from "react";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { messagesService } from "@/server/messages/service";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestActor } from "@/server/request";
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
  const actor = await getRequestActor();
  if (!actor) return null;
  const db = getDb();
  const access = await getRequestAccess();
  const [{ timeZone }, events] = await Promise.all([
    getChapterSettings(db),
    isOn(db, "events", access),
  ]);
  return (
    <>
      <EventsOffered on={events} />
      {messagesService() ? (
        <LiveMessages
          me={actor.memberId}
          managesChats={access !== null && can(access, "manage-chapter-chats")}
          timeZone={timeZone}
        />
      ) : (
        <MadeUpMessages timeZone={timeZone} />
      )}
      {children}
    </>
  );
}
