import { bySystemAdmin } from "@/lib/system-admin-name";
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
import { loadGrantedAdmins, SEE_THE_SYSTEM_PAGE } from "@/server/system-access";
import { requireSystemPage } from "@/server/system-page-access";
import { AdminsBox } from "../../(shell)/permissions/admins";
import { Page } from "../../_shell/page-frame";
import { PeopleLine } from "../people";
import {
  allowSwitches,
  allowSystemPage,
  dropAdmin,
  forceReset,
  resetTwoStep,
  stopSwitches,
  stopSystemPage,
} from "./actions";
import { AddAnAdmin } from "./add-an-admin";
import { GrantAdmins } from "./grant-admins";
import { OtherResets } from "./others";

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
  const [admins, can, everyone, { timeZone }, switchAdmins, pageAdmins] =
    await Promise.all([
      listAdmins(db),
      whoCanChangePermissions(db),
      pickerMembers(db, OUTSIDER),
      getChapterSettings(db),
      loadSwitchAdmins(db),
      loadGrantedAdmins(db, SEE_THE_SYSTEM_PAGE),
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
  const others = holders.flatMap((memberId) => {
    const offer = offers.get(memberId);
    const person = names.get(memberId);
    return offer && person && !ids.has(memberId)
      ? [{ memberId, name: person.name, initials: person.initials, offer }]
      : [];
  });
  const people = everyone.filter((m) => !ids.has(m.id));
  // A new copy with no members yet: there's nobody to choose, so only the
  // Admins box, with its empty state.
  const noMembers = everyone.length === 0;
  const notChosen = (chosen: { memberId: string }[]) =>
    admins
      .filter((a) => !chosen.some((c) => c.memberId === a.memberId))
      .map((a) => ({
        id: a.memberId,
        name: a.name,
        initials: a.initials,
        detail: "",
      }));

  return (
    <Page
      title="Admins"
      width="list"
      sub={
        <PeopleLine>
          Admins are members who can change every permission in the chapter: who
          runs events, who sees money, who manages members. They don&apos;t need
          a position, and the role has no term.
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
      />
      {!noMembers && (
        <>
          <GrantAdmins
            title="Who else can see the System page"
            line="These admins find System in their Admin menu. They see the numbers but can't change anything here."
            empty="Only system admins can see the System page."
            chosen={pageAdmins}
            admins={notChosen(pageAdmins)}
            allow={allowSystemPage}
            stop={stopSystemPage}
          />
          <GrantAdmins
            title="Who else can change feature switches"
            line="These admins find Feature switches in their Admin menu and can turn features on or off, as you can."
            empty="Only system admins can change feature switches."
            chosen={switchAdmins}
            admins={notChosen(switchAdmins)}
            allow={allowSwitches}
            stop={stopSwitches}
          />
          <OtherResets people={others} />
        </>
      )}
    </Page>
  );
}
