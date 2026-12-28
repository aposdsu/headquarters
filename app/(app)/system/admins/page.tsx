import { bySystemAdmin } from "@/lib/system-admin-name";
import Link from "next/link";
import { connection } from "next/server";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { pickerMembers } from "@/server/groups";
import { loadMemberNames } from "@/server/members/name";
import { permissionGivers } from "@/server/members/sign-in-guard";
import { whoCanChangePermissions } from "@/server/permissions/last-admin";
import { listAdmins } from "@/server/roles";
import { twoStepResetOffer, withTwoStep } from "@/server/two-step";
import { requireSystemPage } from "@/server/system-page-access";
import { AdminsBox } from "../../(shell)/permissions/admins";
import { Page } from "../../_shell/page-frame";
import { Button } from "@/components/ui/button";
import { PeopleLine } from "../people";
import { loadPermissionSources } from "@/server/permissions/sources";
import { dropAdmin, forceReset, resetTwoStep } from "./actions";
import { AddAnAdmin } from "./add-an-admin";
import { InviteFirstAdmin } from "./invite-admin";
import { PermissionManagers } from "./permission-managers";

// The system admin's Admins page: who has the admin role, and adding and
// removing it, which is how a new chapter gets its first admins. The system
// layout lets only the system admin in.
export const instant = false;

// The system admin sees no private profile fields in the picker.
const OUTSIDER = {
  memberId: "",
  isAdmin: false,
  onExecutiveBoard: false,
  managesRoster: false,
  isOfficer: false,
  accountTypeIds: [],
  groupIds: [],
  positionIds: [],
};

export default async function AdminsPage() {
  await requireSystemPage();
  // Read at request time: who's an admin changes, and the switch reads the clock.
  await connection();
  const db = getDb();
  if (!(await isOn(db, "roles-and-grants", null))) {
    return <Page title="Admins" width="list" />;
  }
  const [admins, can, everyone, { timeZone }] = await Promise.all([
    listAdmins(db),
    whoCanChangePermissions(db),
    pickerMembers(db, OUTSIDER),
    getChapterSettings(db),
  ]);
  const ids = new Set(admins.map((a) => a.memberId));
  // Whose two-step sign-in only the system admin can reset: the admins, and
  // anyone else who can change permissions.
  const resets = await isOn(db, "force-password-reset", null);
  const holders = resets
    ? [...(await permissionGivers(db, await withTwoStep(db)))]
    : [];
  const names = await loadMemberNames(db, holders);
  const offers = new Map(
    await Promise.all(
      holders.map(async (id) => [id, await twoStepResetOffer(db, id)] as const),
    ),
  );
  const managers = await Promise.all(
    holders
      .filter((id) => !ids.has(id))
      .flatMap((memberId) => {
        const offer = offers.get(memberId);
        const person = names.get(memberId);
        return offer && person ? [{ memberId, offer, ...person }] : [];
      })
      .map(async ({ memberId, name, initials, offer }) => ({
        memberId,
        name,
        initials,
        offer,
        from: await roleFrom(db, memberId),
      })),
  );
  const people = everyone.filter((m) => !ids.has(m.id));
  // With no admins yet, the empty state's invitation is the way in, and no
  // other box shows. With no members either (a new copy), there's nobody to
  // pick, so there's no main button.
  const noAdmins = admins.length === 0;
  const noMembers = everyone.length === 0;

  return (
    <Page
      title="Admins"
      width="list"
      sub={
        <PeopleLine>
          Admins run the chapter: they can change every member&apos;s
          permissions, with or without a position, until the role is removed.
          People who look after the app itself are on{" "}
          <Link href="/system/system-admins" className="text-link underline">
            System admins
          </Link>
          .
        </PeopleLine>
      }
      actions={noMembers ? undefined : <AddAnAdmin people={people} />}
    >
      <AdminsBox
        variant="system"
        admins={admins.map((a) => ({
          twoStep: offers.get(a.memberId) ?? undefined,
          memberId: a.memberId,
          name: a.name,
          initials: a.initials,
          meta: `Admin since ${formatChapterTime(a.addedAt, timeZone, "MMM d, yyyy")} · Added by ${a.addedBy?.name ?? bySystemAdmin(a.addedBySystemAdmin)}`,
        }))}
        last={can.size === 1 && ids.has([...can][0]) ? [...can][0] : null}
        remove={dropAdmin}
        resetTwoStep={resetTwoStep}
        forceReset={resets ? forceReset : undefined}
        emptyAction={
          <InviteFirstAdmin
            button={(open) => (
              <Button variant="primary" onClick={open}>
                Invite the first admin
              </Button>
            )}
          />
        }
      />
      {!noAdmins && <PermissionManagers people={managers} />}
    </Page>
  );
}

/**
 * Where someone's way to change permissions comes from, for the Permission
 * managers box: "Their role comes from being President".
 */
async function roleFrom(db: ReturnType<typeof getDb>, memberId: string) {
  const sourced = await loadPermissionSources(db, memberId);
  const sources =
    sourced.permissions.find((p) => p.permission === "change-permissions")
      ?.sources ?? [];
  for (const s of sources) {
    if (s.kind === "role" && s.holder.kind === "position") {
      return `Their role comes from being ${s.holder.name}`;
    }
    if (s.kind === "override") {
      return `Their role comes from being ${s.positionName}`;
    }
  }
  const role = sources.find((s) => s.kind === "role");
  // Placeholder copy, not yet worded by the designer: a role given to a
  // group, a status or the person alone rather than a position.
  return role?.kind === "role"
    ? `Their role comes from ${role.holder.name}`
    : "Their role lets them change permissions";
}
