import { SettingsList } from "../../(shell)/settings/frame";
import NameAndLogoPage from "./name-and-logo/page";
import { OnlyOnThisPage } from "./only-on-this-page";
import { systemSettingsGroups } from "./layout";
import { requireSystemPage } from "@/server/system-page-access";

// The system admin's Settings: phones list its groups, each with its summary
// line; tablet and desktop open Name and logo beside the sub-navigation.
export const instant = false;
export default async function SettingsPage() {
  await requireSystemPage();
  return (
    <>
      <SettingsList groups={await systemSettingsGroups()} />
      <div className="hidden settings-menu:block">
        <OnlyOnThisPage path="/system/settings">
          <NameAndLogoPage />
        </OnlyOnThisPage>
      </div>
    </>
  );
}
