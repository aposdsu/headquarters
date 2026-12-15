import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { RoleForm } from "../../role-form";

// New role: a name and the permissions it gives.
export const instant = false;
export default async function NewRolePage() {
  await requireFeature("roles-and-grants");
  const access = await getRequestAccess();
  return (
    <Page title="New role" width="form">
      {access && can(access, "change-permissions") ? (
        <RoleForm />
      ) : (
        <NoPermission />
      )}
    </Page>
  );
}
