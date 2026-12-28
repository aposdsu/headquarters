import { SettingsList } from "../../(shell)/settings/frame";
import YourAccountPage from "./account/page";
import { systemSettingsGroups } from "./layout";
import { requireSystemPage } from "@/server/system-page-access";

// The system admin's Settings: phones list its groups, each with its summary
// line; tablet and desktop open Your account beside the sub-navigation.
export const instant = false;
export default async function SettingsPage() {
  await requireSystemPage("/system/settings");
  return (
    <>
      <SettingsList groups={await systemSettingsGroups()} />
      <div className="hidden settings-menu:block">
        <YourAccountPage />
      </div>
    </>
  );
}
