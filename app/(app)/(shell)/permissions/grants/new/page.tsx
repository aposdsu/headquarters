import { notFound } from "next/navigation";
import { listAccountTypes } from "@/server/account-types";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { listGroups, pickerMembers } from "@/server/groups";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { PERMISSIONS } from "@/server/permissions/list";
import { audiences, listRoles } from "@/server/roles";
import { listTerms, termForToday } from "@/server/terms";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { GrantForm, type Choice } from "./grant-form";

const LABEL = new Map<string, string>(
  PERMISSIONS.map((p) => [p.name, p.label]),
);

// Grant a role: a role, who gets it (a group, position, account type or
// member) and the term it lasts.
export const instant = false;
export default async function GrantRolePage({
  searchParams,
}: PageProps<"/permissions/grants/new">) {
  await requireFeature("roles-and-grants");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-permissions")) {
    return (
      <Page title="Grant a role" width="form">
        <NoPermission />
      </Page>
    );
  }
  const viewer = await getRequestViewer();
  if (!viewer) notFound();
  const { role } = await searchParams;
  const db = getDb();
  const [roles, terms, today, groups, types, people] = await Promise.all([
    listRoles(db),
    listTerms(db),
    termForToday(db),
    listGroups(db, null),
    listAccountTypes(db),
    pickerMembers(db, viewer),
  ]);
  // How many people each choice covers, term by term, for the picker's
  // second lines and the audience line.
  const reach = Object.fromEntries(
    await Promise.all(
      terms.map(async (t) => {
        const counts = await audiences(db, t.id);
        return [
          t.id,
          Object.fromEntries([...counts].map(([k, ids]) => [k, ids.length])),
        ] as const;
      }),
    ),
  );
  const choices: Choice[] = [
    ...types.map((t) => ({
      kind: "account-type" as const,
      id: t.id,
      name: t.name,
      initials: "",
    })),
    ...groups.map((g) => ({
      kind: "group" as const,
      id: g.id,
      name: g.name,
      initials: "",
    })),
    ...groups.flatMap((g) =>
      g.positions.map((p) => ({
        kind: "position" as const,
        id: p.id,
        name: p.name,
        called: p.called,
        initials: "",
        groupName: g.name,
      })),
    ),
    ...people.map((m) => ({
      kind: "member" as const,
      id: m.id,
      name: m.name,
      initials: m.initials,
      detail: m.detail,
    })),
  ];

  return (
    <Page title="Grant a role" width="form">
      <GrantForm
        roles={roles.map((r) => ({
          id: r.id,
          name: r.name,
          allows: r.permissions.map((p) => LABEL.get(p) ?? p),
        }))}
        terms={terms.map((t) => ({ id: t.id, name: t.name }))}
        defaults={{
          roleId: roles.find((r) => r.id === role)?.id ?? "",
          termId: today?.id ?? terms[0]?.id ?? "",
        }}
        choices={choices}
        reach={reach}
      />
    </Page>
  );
}
