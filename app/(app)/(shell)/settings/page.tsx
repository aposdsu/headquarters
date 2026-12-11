import { NoPermission, SettingsList } from "./frame";
import { loadSettingsGroups } from "./groups";
import GeneralPage from "./chapter/general/page";
import MenuPage from "./chapter/menu/page";

// Phones list the groups; tablet and desktop open the first one beside the
// sub-navigation (DESIGN.md › Page patterns › 6. Settings).
export const instant = false;
export default async function SettingsPage() {
  const groups = await loadSettingsGroups();
  if (!groups.length) return <NoPermission />;
  const First = groups[0].slug === "general" ? GeneralPage : MenuPage;
  return (
    <>
      <SettingsList groups={groups} />
      <div className="hidden md:block">
        <First />
      </div>
    </>
  );
}
