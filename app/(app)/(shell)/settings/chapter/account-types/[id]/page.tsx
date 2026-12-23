import { notFound } from "next/navigation";
import { givenToAccountTypes, listAccountTypes } from "@/server/account-types";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../../frame";
import { AccountTypeForm } from "../account-type-form";

// Settings › Chapter › Account types › one account type's form.
export const instant = false;
export default async function AccountTypePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireFeature("chapter-setup");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  const { id } = await params;
  const db = getDb();
  const [types, given, rosterOn] = await Promise.all([
    listAccountTypes(db),
    givenToAccountTypes(db),
    isOn(db, "roster", access),
  ]);
  const editing = types.find((t) => t.id === id);
  if (!editing) notFound();
  return (
    <AccountTypeForm
      editing={editing}
      types={types}
      given={given}
      rosterOn={rosterOn}
    />
  );
}
