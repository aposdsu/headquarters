import type { ReactNode } from "react";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { EventsOffered } from "./event-cards/offered";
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
  const db = getDb();
  const [{ timeZone }, events] = await Promise.all([
    getChapterSettings(db),
    getRequestAccess().then((access) => isOn(db, "events", access)),
  ]);
  return (
    <>
      <EventsOffered on={events} />
      <MadeUpMessages timeZone={timeZone} />
      {children}
    </>
  );
}
