import { listAccountTypes } from "@/server/account-types";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../../frame";
import { AccountTypeForm } from "../account-type-form";

// Settings › Chapter › Account types › New account type.
export const instant = false;
export default async function NewAccountTypePage() {
  await requireFeature("chapter-setup");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  return (
    <AccountTypeForm editing={null} types={await listAccountTypes(getDb())} />
  );
}
