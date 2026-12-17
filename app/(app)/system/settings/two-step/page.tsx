import { connection } from "next/server";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { getTwoStepSettings, twoStepCounts } from "@/server/two-step";
import { TwoStepForm } from "./two-step-form";
import { requireSystemPage } from "@/server/system-page-access";

// The system admin's two-step sign-in rules: Off, Optional or Required for
// everyone and for admins, and the kinds allowed.
export const instant = false;
export default async function TwoStepSettingsPage() {
  await requireSystemPage("/system/settings/two-step");
  // Read when the page is served, not when it is built.
  await connection();
  const db = getDb();
  const [settings, counts, on] = await Promise.all([
    getTwoStepSettings(db),
    twoStepCounts(db),
    isOn(db, "two-step-sign-in", null),
  ]);
  return <TwoStepForm saved={settings} counts={counts} switchedOn={on} />;
}
