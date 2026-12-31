import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { loadRoster } from "@/server/members/roster";
import { can } from "@/server/permissions/check";
import { hiddenPermissions } from "@/server/permissions/offered";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { listRoles } from "@/server/roles";
import { Page } from "../../_shell/page-frame";
import { plural } from "../groups/parts";
import { NoPermission } from "../settings/frame";
import { LookUpPerson } from "./look-up";
import { NeedsJavaScript } from "./parts";
import { NewRoleButton } from "./tabs";

// Permissions: the built-in admin role, then every role, and a way to find
// where one member's permissions come from. Assigning roles is on Role assignments.
export const instant = false;

export default async function PermissionsPage({
  searchParams,
}: PageProps<"/permissions">) {
  await requireFeature("roles-and-grants");
  const params = await searchParams;
  // The Grants and Admins tabs moved to Role assignments.
  if (params.tab === "grants" || params.tab === "admins") {
    redirect(
      params.tab === "admins"
        ? "/roles?tab=admins"
        : `/roles${typeof params.term === "string" ? `?term=${params.term}` : ""}`,
    );
  }
  const access = await getRequestAccess();
  if (!access || !can(access, "change-permissions")) {
    return (
      <Page title="Permissions" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [roles, hidden] = await Promise.all([
    listRoles(db),
    hiddenPermissions(db),
  ]);
  const hides: ReadonlySet<string> = hidden;

  // Everyone, with or without a sign-in yet.
  const viewer = await getRequestViewer();
  const profilesOn = await isOn(db, "roster", access);
  const people =
    viewer && profilesOn ? (await loadRoster(db, viewer)).members : null;

  return (
    <Page
      title="Permissions"
      width="full"
      actions={<NewRoleButton variant="primary" className="max-md:hidden" />}
    >
      <div className="max-w-[1280px]">
        <NewRoleButton variant="default" className="mt-4 w-full md:hidden" />
        <NeedsJavaScript>
          Making roles needs JavaScript. Turn it on in your browser.
        </NeedsJavaScript>
        {people && (
          <LookUpPerson
            people={people.map((m) => ({
              id: m.id,
              name: m.name,
              initials: m.initials,
              detail: m.status?.name ?? "",
            }))}
          />
        )}
      </div>
      <div className="mt-4 max-w-[1280px]">
        <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
          <RoleRow
            href="/permissions/roles/admin"
            title="Admin"
            meta="All permissions · No end date"
            builtIn
          />
          {roles.map((r) => (
            <RoleRow
              key={r.id}
              href={`/permissions/roles/${r.id}`}
              title={r.name}
              meta={`${plural(r.permissions.filter((p) => !hides.has(p)).length, "permission")} · given ${plural(r.grantCount, "time")}`}
            />
          ))}
        </ul>
      </div>
    </Page>
  );
}

function RoleRow({
  href,
  title,
  meta,
  builtIn = false,
}: {
  href: string;
  title: string;
  meta: string;
  builtIn?: boolean;
}) {
  return (
    <li className="border-t border-border-muted first:border-0">
      <Link
        href={href}
        prefetch={false}
        className="flex min-h-14 items-center gap-2 px-4 py-2 focus-inside hover:bg-control-hover"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className={TYPE.itemTitle}>{title}</span>
            {builtIn && <StatusLabel>Built in</StatusLabel>}
          </span>
          <span className={cn("block text-fg-muted", TYPE.small)}>{meta}</span>
        </span>
        <ChevronRight aria-hidden className="size-4 text-fg-muted" />
      </Link>
    </li>
  );
}
