"use server";

import { closeBanner, markPopupsSeen } from "@/server/actions/announcements";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

/** Closes an announcement's banner for the signed-in member, on every device. */
export async function closeAnnouncementBanner(input: unknown) {
  return closeBanner(getDb(), await getRequestActor(), input);
}

/** Marks the pop-ups of the window the member closed as seen, on every device. */
export async function markAnnouncementPopupsSeen(input: unknown) {
  return markPopupsSeen(getDb(), await getRequestActor(), input);
}
