import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { hiddenPermissions } from "@/server/permissions/offered";
import { getRequestAccess } from "@/server/request";
import { coveredCount, getRole, roleGrants } from "@/server/roles";
import { Page } from "../../../../_shell/page-frame";
import { Box } from "../../../groups/parts";
import { GiveRole } from "../../../roles/give-role";
import { NoPermission } from "../../../settings/frame";
import { grantLine, HolderAvatar } from "../../parts";
import { DeleteRole, RoleForm } from "../../role-form";

// A role's page: its form, who it's granted to, and Delete. The built-in
// admin role has a page of its own words and no form.
export const instant = false;
export default async function RolePage({
  params,
}: PageProps<"/permissions/roles/[id]">) {
  await requireFeature("roles-and-grants");
  const { id } = await params;
  const access = await getRequestAccess();
  if (!access || !can(access, "change-permissions")) {
    return (
      <Page title="Role" width="form">
        <NoPermission />
      </Page>
    );
  }
  if (id === "admin") {
    return (
      <Page title="Admin" width="form">
        <div className="flex flex-col items-start gap-3">
          <StatusLabel>Built in</StatusLabel>
          <p>
            Admins have every permission. The role is assigned from a member&apos;s
            page or Role assignments, and has no term.
          </p>
          {can(access, "assign-roles") && (
            <Link
              href="/roles?tab=admins"
              prefetch={false}
              className="text-link"
            >
              Go to Role assignments
            </Link>
          )}
        </div>
      </Page>
    );
  }
  if (!z.uuid().safeParse(id).success) notFound();
  const db = getDb();
  const role = await getRole(db, id);
  if (!role) notFound();
  const grants = await roleGrants(db, id);
  const covers = await coveredCount(db, grants);
  const formRole = { ...role, covers };
  const hidden = await hiddenPermissions(db);

  return (
    <Page title={role.name} width="form">
      <RoleForm role={formRole} hidden={[...hidden]} />
      <div className="mt-8 flex flex-col items-start gap-6 pb-24 lg:pb-0 [&>section]:w-full">
        <Box title="Assigned to" count={grants.length}>
          {grants.map((g) => (
            <li
              key={g.id}
              className="flex min-h-14 items-center gap-3 border-t border-border-muted px-4 py-2 first:border-0"
            >
              <HolderAvatar holder={g.holder} />
              <span className="min-w-0 flex-1">
                <span className={cn("block", TYPE.itemTitle)}>
                  {g.roleName}
                </span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {grantLine(g.holder, g.termName)}
                </span>
              </span>
            </li>
          ))}
          {can(access, "assign-roles") && (
            <li className="border-t border-border-muted first:border-0">
              <GiveRole roleId={role.id}>
                {(open) => (
                  <button
                    type="button"
                    onClick={open}
                    className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-link focus-inside hover:bg-control-hover"
                  >
                    <span className="flex-1">Assign this role</span>
                    <ChevronRight aria-hidden className="size-4" />
                  </button>
                )}
              </GiveRole>
            </li>
          )}
        </Box>
        <DeleteRole role={formRole} />
      </div>
    </Page>
  );
}
