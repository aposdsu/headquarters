import { getDb } from "@/server/db";
import { menuPageGroups } from "@/server/menu";
import { getMenuSettings } from "@/server/menu-settings";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../frame";
import { featuresOn } from "../../groups";
import { MenuSettingsView } from "./menu-settings";

// Settings › Chapter › Menu (DESIGN.md › Chapter settings › Menu).
export const instant = false;
export default async function MenuPage() {
  const access = await getRequestAccess();
  if (!access || !can(access, "change-the-menu")) return <NoPermission />;
  const settings = await getMenuSettings(getDb());
  return (
    <MenuSettingsView
      groups={menuPageGroups(await featuresOn(access), settings)}
      links={settings.links}
    />
  );
}
