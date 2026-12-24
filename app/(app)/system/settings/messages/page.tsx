import { notFound } from "next/navigation";
import { connection } from "next/server";
import { fileSize } from "@/lib/file-detail";
import { getDb } from "@/server/db";
import { isOnForAnyone } from "@/server/features/check";
import { savedGroupLimit } from "@/server/messages/chats";
import { GB, messagesSpace } from "@/server/messages/space";
import { gigabytes } from "@/server/meter-alerts";
import { requireSystemPage } from "@/server/system-page-access";
import { MessagesForm } from "./messages-form";

// How big a group in Messages can be, and the space for photos and files. There from the first testers on, so it's
// set before everyone has Messages.
export const instant = false;
export default async function MessagesSettingsPage() {
  await requireSystemPage("/system/settings/messages");
  // Read when the page is served, not when it is built.
  await connection();
  const db = getDb();
  if (!(await isOnForAnyone(db, "messages"))) notFound();
  const { spaceGb, usedBytes } = await messagesSpace(db);
  return (
    <MessagesForm
      mostPeople={await savedGroupLimit(db)}
      spaceGb={spaceGb}
      used={
        usedBytes === null
          ? null
          : usedBytes < GB
            ? fileSize(usedBytes)
            : `${gigabytes(usedBytes)} GB`
      }
    />
  );
}
