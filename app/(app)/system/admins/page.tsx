import { TYPE } from "@/components/ui/type";
import { bySystemAdmin } from "@/lib/system-admin-name";
import { cn } from "@/lib/utils";
import { connection } from "next/server";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { loadSwitchAdmins } from "@/server/features/switches";
import { pickerMembers } from "@/server/groups";
import { loadMemberNames } from "@/server/members/name";
import { permissionGivers } from "@/server/members/sign-in-guard";
import { whoCanChangePermissions } from "@/server/permissions/last-admin";
import { listAdmins } from "@/server/roles";
import { twoStepResetOffer, withTwoStep } from "@/server/two-step";
import { AddAdmin, AdminsBox } from "../../(shell)/permissions/admins";
import { Page } from "../../_shell/page-frame";
import { dropAdmin, forceReset, makeAdmin, resetTwoStep } from "./actions";
import { OtherResets } from "./others";
import { SwitchAdmins } from "./switch-admins";
import { requireSystemPage } from "@/server/system-page-access";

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
  await requireSystemPage("/system/admins");
  // Read at request time: who's an admin changes, and the switch reads the clock.
  await connection();
  const db = getDb();
  if (!(await isOn(db, "roles-and-grants", null))) {
    return <Page title="Admins" width="list" />;
  }
  const [admins, can, everyone, { timeZone }, switchAdmins] = await Promise.all(
    [
      listAdmins(db),
      whoCanChangePermissions(db),
      pickerMembers(db, OUTSIDER),
      getChapterSettings(db),
      loadSwitchAdmins(db),
    ],
  );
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
  const others = holders.flatMap((memberId) => {
    const offer = offers.get(memberId);
    const person = names.get(memberId);
    return offer && person && !ids.has(memberId)
      ? [{ memberId, name: person.name, initials: person.initials, offer }]
      : [];
  });
  const people = everyone.filter((m) => !ids.has(m.id));
  const add = (phone: boolean) => (
    <AddAdmin
      variant="system"
      people={people}
      add={makeAdmin}
      buttonVariant={phone ? "default" : "primary"}
      iconOnly={phone}
      className={phone ? "md:hidden" : "max-md:hidden"}
    />
  );

  return (
    <Page
      title="Admins"
      width="list"
      actions={
        <>
          {add(false)}
          {add(true)}
        </>
      }
    >
      <p className={cn("mt-2 mb-4 text-fg-muted", TYPE.small)}>
        Admins can change every permission in HQ. They don&apos;t need a
        position, and their role has no term.
      </p>
      <AdminsBox
        variant="system"
        admins={admins.map((a) => ({
          twoStep: offers.get(a.memberId) ?? undefined,
          memberId: a.memberId,
          name: a.name,
          initials: a.initials,
          meta: `Admin since ${formatChapterTime(a.addedAt, timeZone, "MMM d")} · Added by ${a.addedBy?.name ?? bySystemAdmin(a.addedBySystemAdmin)}`,
        }))}
        last={can.size === 1 && ids.has([...can][0]) ? [...can][0] : null}
        remove={dropAdmin}
        resetTwoStep={resetTwoStep}
        forceReset={resets ? forceReset : undefined}
      />
      <OtherResets people={others} />
      <SwitchAdmins
        chosen={switchAdmins}
        admins={admins
          .filter((a) => !switchAdmins.some((s) => s.memberId === a.memberId))
          .map((a) => ({
            id: a.memberId,
            name: a.name,
            initials: a.initials,
            detail: "",
          }))}
      />
    </Page>
  );
}
