import { getCheckInSettings } from "@/server/check-in";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../frame";
import { CheckInForm } from "./check-in-form";

// Settings › Chapter › Check-in: the ways members can check in, how near
// the organiser counts, and whether people not signed up can check in.
export const instant = false;
export default async function CheckInSettingsPage() {
  await requireFeature("check-in");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  return <CheckInForm saved={await getCheckInSettings(getDb())} />;
}
