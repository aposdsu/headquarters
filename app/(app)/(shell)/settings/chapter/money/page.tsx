import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { getVenmoAccount, runsStore } from "@/server/store";
import { NoPermission } from "../../frame";
import { MoneyForm } from "./money-form";

// Settings › Chapter › Money: the chapter's Venmo account, which members pay
// store orders to.
export const instant = false;

export default async function MoneySettingsPage() {
  await requireFeature("store");
  const access = await getRequestAccess();
  if (!access || !runsStore(access)) return <NoPermission />;
  return <MoneyForm saved={(await getVenmoAccount(getDb())) ?? ""} />;
}
