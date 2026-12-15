import { SettingsList } from "../../(shell)/settings/frame";
import TwoStepSettingsPage from "./two-step/page";
import { systemSettingsGroups } from "./layout";

// Phones list the groups; tablet and desktop open the first one beside the
// sub-navigation.
export const instant = false;
export default async function SettingsPage() {
  return (
    <>
      <SettingsList groups={await systemSettingsGroups()} />
      <div className="hidden md:block">
        <TwoStepSettingsPage />
      </div>
    </>
  );
}
