import { listAccountTypes } from "@/server/account-types";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../frame";
import { AccountTypesList } from "./account-types-list";

// Settings › Chapter › Account types (DESIGN.md › Chapter settings › Account types).
export const instant = false;
export default async function AccountTypesPage() {
  await requireFeature("chapter-setup");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  const db = getDb();
  const [types, rosterOn] = await Promise.all([
    listAccountTypes(db),
    isOn(db, "roster", access),
  ]);
  return <AccountTypesList types={types} rosterOn={rosterOn} />;
}
