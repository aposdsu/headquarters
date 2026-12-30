import { KeptPage } from "@/components/kept-page";
import { givenToAccountTypes, listAccountTypes } from "@/server/account-types";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../frame";
import { AccountTypesList } from "./account-types-list";

// Settings › Chapter › Account types.
export const instant = false;
export default async function AccountTypesPage() {
  await requireFeature("chapter-setup");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return (
      <KeptPage lost="not-allowed">
        <NoPermission />
      </KeptPage>
    );
  }
  const db = getDb();
  const [types, given, rosterOn] = await Promise.all([
    listAccountTypes(db),
    givenToAccountTypes(db),
    isOn(db, "roster", access),
  ]);
  const version = JSON.stringify(types.map((t) => t.id));
  return (
    <KeptPage version={version}>
      <AccountTypesList types={types} given={given} rosterOn={rosterOn} />
    </KeptPage>
  );
}
