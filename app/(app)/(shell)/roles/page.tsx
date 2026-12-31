import { bySystemAdmin } from "@/lib/system-admin-name";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { pickerMembers } from "@/server/groups";
import { can } from "@/server/permissions/check";
import { whoCanChangePermissions } from "@/server/permissions/last-admin";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import {
  audiences,
  holderKey,
  listAdmins,
  listGrants,
  type AdminRow,
} from "@/server/roles";
import { whatWillCarry } from "@/server/term-start";
import { listTerms, termForToday } from "@/server/terms";
import { Page } from "../../_shell/page-frame";
import { dropAdmin, makeAdmin } from "../permissions/actions";
import { AddAdmin, AdminsBox } from "../permissions/admins";
import { NeedsJavaScript } from "../permissions/parts";
import { NoPermission } from "../settings/frame";
import { GrantsTable } from "./grants-table";
import { GiveRoleButton, RolesTabs } from "./tabs";

// Role assignments: every assignment for a term, and the admins. Assigning a role needs
// Assign roles; the page is for whoever has it.
export const instant = false;

function addedBy(a: AdminRow): string {
  if (a.addedBy) return a.addedBy.name;
  return a.addedBySystemAdmin
    ? bySystemAdmin(a.addedBySystemAdmin)
    : "the system admin";
}

export default async function RolesGivenPage({
  searchParams,
}: PageProps<"/roles">) {
  await requireFeature("roles-and-grants");
  const access = await getRequestAccess();
  if (!access || !can(access, "assign-roles")) {
    return (
      <Page title="Role assignments" width="list">
        <NoPermission />
      </Page>
    );
  }
  const params = await searchParams;
  const tab = params.tab === "admins" ? "admins" : "grants";
  const db = getDb();
  const [terms, today, admins] = await Promise.all([
    listTerms(db),
    termForToday(db),
    listAdmins(db),
  ]);
  const term =
    terms.find((t) => t.id === params.term) ??
    terms.find((t) => t.id === today?.id) ??
    terms[0];
  const [grants, reach] = term
    ? await Promise.all([listGrants(db, term.id), audiences(db, term.id)])
    : [[], new Map<string, string[]>()];

  const viewer = await getRequestViewer();
  const adminsTab =
    tab === "admins"
      ? await (async () => {
          const [who, everyone, { timeZone }] = await Promise.all([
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
            last: who.size === 1 && ids.has([...who][0]) ? [...who][0] : null,
            people: everyone.filter((m) => !ids.has(m.id)),
          };
        })()
      : null;
  // Past terms are read only.
  const now = terms.find((t) => t.id === today?.id);
  const editable = !term || !now || term.startsOn >= now.startsOn;

  const primary = (variant: "primary" | "default", className: string) =>
    adminsTab ? (
      <AddAdmin
        variant="chapter"
        people={adminsTab.people}
        add={makeAdmin}
        buttonVariant={variant}
        className={className}
      />
    ) : (
      <GiveRoleButton variant={variant} className={className} />
    );

  return (
    <Page
      title="Role assignments"
      width="full"
      actions={primary("primary", "max-md:hidden")}
    >
      <div className="max-w-[1280px]">
        {primary("default", "mt-4 w-full md:hidden")}
        <NeedsJavaScript>
          Changing tabs and terms and giving roles need JavaScript. Turn it on
          in your browser to use them.
        </NeedsJavaScript>
      </div>
      <RolesTabs
        tab={tab}
        counts={{ grants: grants.length, admins: admins.length }}
      />
      <div className="mt-4 max-w-[1280px]">
        {adminsTab ? (
          <AdminsBox
            variant="chapter"
            admins={adminsTab.admins}
            last={adminsTab.last}
            remove={dropAdmin}
            hint="Admins can change everyone's permissions. The role doesn't end with the term."
          />
        ) : (
          <GrantsTable
            terms={terms.map((t) => ({ id: t.id, name: t.name }))}
            termId={term?.id ?? ""}
            canRemove={editable}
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
