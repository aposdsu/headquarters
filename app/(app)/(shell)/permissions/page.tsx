import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { bySystemAdmin } from "@/lib/system-admin-name";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { isOn } from "@/server/features/check";
import { can } from "@/server/permissions/check";
import { pickerMembers } from "@/server/groups";
import { loadRoster } from "@/server/members/roster";
import { whoCanChangePermissions } from "@/server/permissions/last-admin";
import { hiddenPermissions } from "@/server/permissions/offered";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import {
  audiences,
  holderKey,
  listAdmins,
  type AdminRow,
  listGrants,
  listRoles,
} from "@/server/roles";
import { whatWillCarry } from "@/server/term-start";
import { listTerms, termForToday } from "@/server/terms";
import { Page } from "../../_shell/page-frame";
import { plural } from "../groups/parts";
import { NoPermission } from "../settings/frame";
import { dropAdmin, makeAdmin } from "./actions";
import { AddAdmin, AdminsBox } from "./admins";
import { LookUpPerson } from "./look-up";
import { NeedsJavaScript } from "./parts";
import { GrantsTab, PermissionTabs, PrimaryAction } from "./tabs";

// Permissions: the Roles tab (the built-in admin role, then every role), the
// Grants tab (one term's grants) and the Admins tab. The tab and term are in
// the address.
export const instant = false;

export default async function PermissionsPage({
  searchParams,
}: PageProps<"/permissions">) {
  await requireFeature("roles-and-grants");
  const access = await getRequestAccess();
  if (
    !access ||
    !(can(access, "change-permissions") || can(access, "assign-roles"))
  ) {
    return (
      <Page title="Permissions" width="list">
        <NoPermission />
      </Page>
    );
  }
  const mayAssign = can(access, "assign-roles");
  const mayChange = can(access, "change-permissions");
  const params = await searchParams;
  const tab =
    params.tab === "grants" || params.tab === "admins" ? params.tab : "roles";
  const db = getDb();
  const [roles, terms, today, admins, hidden] = await Promise.all([
    listRoles(db),
    listTerms(db),
    termForToday(db),
    listAdmins(db),
    hiddenPermissions(db),
  ]);
  const hides: ReadonlySet<string> = hidden;
  const term =
    terms.find((t) => t.id === params.term) ??
    terms.find((t) => t.id === today?.id) ??
    terms[0];
  const [grants, reach] = term
    ? await Promise.all([listGrants(db, term.id), audiences(db, term.id)])
    : [[], new Map<string, string[]>()];

  // Everyone, with or without a sign-in yet: grants reach them either way.
  const viewer = await getRequestViewer();
  const profilesOn = await isOn(db, "roster", access);
  const people =
    viewer && profilesOn ? (await loadRoster(db, viewer)).members : null;

  const adminsTab = tab === "admins" ? await adminsTabData(db, admins) : null;
  // Roles are made with Change permissions; grants and admins are given with Assign roles.
  const primary = (variant: "primary" | "default", className: string) =>
    adminsTab
      ? mayAssign && (
          <AddAdmin
            variant="chapter"
            people={adminsTab.people}
            add={makeAdmin}
            buttonVariant={variant}
            className={className}
          />
        )
      : tab !== "admins" &&
        (tab === "roles" ? mayChange : mayAssign) && (
          <PrimaryAction tab={tab} variant={variant} className={className} />
        );

  return (
    <Page
      title="Permissions"
      width="full"
      actions={primary("primary", "max-md:hidden")}
    >
      {/* The page is as wide as the window only for its tabs' line. */}
      <div className="max-w-[1280px]">
        {primary("default", "mt-4 w-full md:hidden")}
        <NeedsJavaScript>
          Changing tabs and terms, making roles and granting them need
          JavaScript. Turn it on in your browser to use them.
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
      <PermissionTabs
        tab={tab}
        counts={{
          roles: roles.length + 1,
          grants: grants.length,
          admins: admins.length,
        }}
      />
      <div className="mt-4 max-w-[1280px]">
        {adminsTab ? (
          <AdminsBox
            variant="chapter"
            admins={adminsTab.admins}
            last={adminsTab.last}
            remove={mayAssign ? dropAdmin : undefined}
            hint="Admins can change everyone's permissions. The role has no term, and hand-overs never change it."
          />
        ) : tab === "roles" ? (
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
                meta={`${plural(r.permissions.filter((p) => !hides.has(p)).length, "permission")} · granted ${plural(r.grantCount, "time")}`}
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
            carries={
              !!term &&
              !grants.length &&
              (await whatWillCarry(db, [term.id])).length > 0
            }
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

/**
 * The Admins tab: each admin's row, the only person who can change
 * permissions when that's one admin (their row offers nothing), and everyone
 * with an HQ account who isn't an admin yet, for Add an admin.
 */
/** Who added an admin. One a system admin added before it was recorded which says "the system admin". */
function addedBy(a: AdminRow): string {
  if (a.addedBy) return a.addedBy.name;
  return a.addedBySystemAdmin
    ? bySystemAdmin(a.addedBySystemAdmin)
    : "the system admin";
}

async function adminsTabData(db: ReturnType<typeof getDb>, admins: AdminRow[]) {
  const viewer = await getRequestViewer();
  const [can, everyone, { timeZone }] = await Promise.all([
    whoCanChangePermissions(db),
    viewer ? pickerMembers(db, viewer) : [],
    getChapterSettings(db),
  ]);
  const ids = new Set(admins.map((a) => a.memberId));
  return {
    admins: admins.map((a) => ({
      memberId: a.memberId,
      name: a.name,
      initials: a.initials,
      meta: `Admin since ${formatChapterTime(a.addedAt, timeZone, "MMM d, yyyy")} · added by ${addedBy(a)}`,
    })),
    last: can.size === 1 && ids.has([...can][0]) ? [...can][0] : null,
    people: everyone.filter((m) => !ids.has(m.id)),
  };
}
