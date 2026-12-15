import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { audiences, holderKey, listGrants, listRoles } from "@/server/roles";
import { listTerms, termForToday } from "@/server/terms";
import { Page } from "../../_shell/page-frame";
import { plural } from "../groups/parts";
import { NoPermission } from "../settings/frame";
import { NeedsJavaScript } from "./parts";
import { GrantsTab, PermissionTabs, PrimaryAction } from "./tabs";

// Permissions: the Roles tab (the built-in admin role, then every role) and
// the Grants tab (one term's grants). The tab and term are in the address.
export const instant = false;

export default async function PermissionsPage({
  searchParams,
}: PageProps<"/permissions">) {
  await requireFeature("roles-and-grants");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-permissions")) {
    return (
      <Page title="Permissions" width="list">
        <NoPermission />
      </Page>
    );
  }
  const params = await searchParams;
  const tab = params.tab === "grants" ? "grants" : "roles";
  const db = getDb();
  const [roles, terms, today] = await Promise.all([
    listRoles(db),
    listTerms(db),
    termForToday(db),
  ]);
  const term =
    terms.find((t) => t.id === params.term) ??
    terms.find((t) => t.id === today?.id) ??
    terms[0];
  const [grants, reach] = term
    ? await Promise.all([listGrants(db, term.id), audiences(db, term.id)])
    : [[], new Map<string, string[]>()];

  return (
    <Page
      title="Permissions"
      width="list"
      actions={
        <PrimaryAction tab={tab} variant="primary" className="max-md:hidden" />
      }
    >
      <PrimaryAction
        tab={tab}
        variant="default"
        className="mt-4 w-full md:hidden"
      />
      {/* Placeholder copy, not yet worded by the designer. */}
      <NeedsJavaScript>
        Changing tabs and terms, making roles and granting them need JavaScript.
        Turn it on in your browser to use them.
      </NeedsJavaScript>
      <PermissionTabs
        tab={tab}
        counts={{ roles: roles.length + 1, grants: grants.length }}
      />
      <div className="mt-4">
        {tab === "roles" ? (
          <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
            <RoleRow
              href="/permissions/roles/admin"
              title="Admin"
              meta="Every permission · given by name, no term"
              builtIn
            />
            {roles.map((r) => (
              <RoleRow
                key={r.id}
                href={`/permissions/roles/${r.id}`}
                title={r.name}
                meta={`${plural(r.permissions.length, "permission")} · granted ${plural(r.grantCount, "time")}`}
              />
            ))}
          </ul>
        ) : (
          <GrantsTab
            terms={terms.map((t) => ({ id: t.id, name: t.name }))}
            termId={term?.id ?? ""}
            grants={grants.map((g) => ({
              ...g,
              covers:
                g.holder.kind === "member"
                  ? 1
                  : (reach.get(holderKey(g.holder))?.length ?? 0),
            }))}
          />
        )}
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
        className="flex min-h-14 items-center gap-2 px-4 py-2 hover:bg-control-hover"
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
