import type { ReactNode } from "react";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { messagesService } from "@/server/messages/service";
import { getRequestActor } from "@/server/request";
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
  const { timeZone } = await getChapterSettings(getDb());
  return (
    <>
      {messagesService() ? (
        <LiveMessages me={actor.memberId} timeZone={timeZone} />
      ) : (
        <MadeUpMessages timeZone={timeZone} />
      )}
      {children}
    </>
  );
}
