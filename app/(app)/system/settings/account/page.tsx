import { connection } from "next/server";
import { getDb } from "@/server/db";
import { systemAdminOwnName } from "@/server/system-admins";
import { requestVisit, requireSystemPage } from "@/server/system-page-access";
import { YourName } from "./your-name";

// The system admin's own account: the name they show by.
export const instant = false;
export default async function YourAccountPage() {
  await requireSystemPage("/system/settings/account");
  await connection();
  const visit = await requestVisit();
  return <YourName saved={await systemAdminOwnName(getDb(), visit.id ?? "")} />;
}
