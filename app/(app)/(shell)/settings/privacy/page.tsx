import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { getPreference } from "@/server/preferences";
import { memberRecordsVisits } from "@/server/recording";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { MessagesPrivacy } from "./messages-box";
import { PrivacySettings } from "./settings";

// Settings › You › Privacy.
export const instant = false;

export default async function PrivacySettingsPage() {
  const access = await getRequestAccess();
  const actor = await getRequestActor();
  if (!access || !actor) return null;
  const db = getDb();
  return (
    <div className="flex flex-col gap-4">
      <PrivacySettings
        records={await memberRecordsVisits(db, access.memberId)}
      />
      {(await isOn(db, "messages", access)) && (
        <MessagesPrivacy start={await getPreference(db, actor, "messages")} />
      )}
    </div>
  );
}
