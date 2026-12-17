import { getDb } from "@/server/db";
import { memberRecordsVisits } from "@/server/recording";
import { getRequestAccess } from "@/server/request";
import { PrivacySettings } from "./settings";

// Settings › You › Privacy.
export const instant = false;

export default async function PrivacySettingsPage() {
  const access = await getRequestAccess();
  if (!access) return null;
  return (
    <PrivacySettings
      records={await memberRecordsVisits(getDb(), access.memberId)}
    />
  );
}
