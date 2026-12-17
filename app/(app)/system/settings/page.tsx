import { SettingsList } from "../../(shell)/settings/frame";
import { systemSettingsGroups } from "./layout";
import { requireSystemPage } from "@/server/system-page-access";

// The system admin's Settings lists its groups, each with its summary line,
// on every width.
export const instant = false;
export default async function SettingsPage() {
  await requireSystemPage("/system/settings");
  return <SettingsList groups={await systemSettingsGroups()} everyWidth />;
}
