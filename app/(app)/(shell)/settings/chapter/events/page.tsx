import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { getWaitlistSettings } from "@/server/waitlist";
import { clockWords } from "@/lib/waking-hours";
import { NoPermission } from "../../frame";
import { EventsForm } from "./events-form";

// Settings › Chapter › Events: rules for every event in the chapter. For now
// the one rule is whether members joining a waiting list may choose "Ask me
// first".
export const instant = false;
export default async function EventSettingsPage() {
  await requireFeature("waiting-list");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  const { askFirst, holdHours, waking } = await getWaitlistSettings(getDb());
  const hours = `${holdHours} hour${holdHours === 1 ? "" : "s"}`;
  return (
    <EventsForm
      saved={{ askFirst }}
      askFirstHint={`Off: when a spot opens, the next person waiting gets it at once and is told. On: each member joining chooses, and anyone who chose Ask me first has ${hours} to take the spot, counting only ${clockWords(waking.start)} to ${clockWords(waking.end)}. In the last ${hours} before sign-ups close, everyone is moved in at once.`}
    />
  );
}
