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
import { Button, buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { adminsNeed, type AdminSwitch } from "@/server/get-started";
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
  const missing = await adminsNeed(db);
  const admits = missing.length === 0;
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
      sub={<AdminsLine />}
      actions={
        noMembers || !admits ? undefined : <AddAnAdmin people={people} />
      }
    >
      {!admits && <SwitchesFirst missing={missing} />}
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
        remove={missing.includes("roles-and-grants") ? undefined : dropAdmin}
        resetTwoStep={resetTwoStep}
        forceReset={resets ? forceReset : undefined}
        emptyAction={
          admits && (
            <InviteFirstAdmin
              button={(open) => (
                <Button variant="primary" onClick={open}>
                  Invite the first admin
                </Button>
              )}
            />
          )
        }
      />
      {!noAdmins && <PermissionManagers people={managers} />}
    </Page>
  );
}

function AdminsLine() {
  return (
    <PeopleLine>
      Admins run the chapter: they can change every member&apos;s permissions,
      with or without a position, until the role is removed. People who look
      after the app itself are on{" "}
      <Link href="/system/system-admins" className="text-link underline">
        System admins
      </Link>
      .
    </PeopleLine>
  );
}

const NEEDS = {
  invitations: [
    "Admins need Invitations turned on.",
    "Until it’s on for everyone, an invitation can’t be sent or accepted, so no admin can be added.",
  ],
  "roles-and-grants": [
    "Admins need Roles and grants turned on.",
    "Until it’s on for everyone, the admin role can’t be given or removed.",
  ],
  both: [
    "Admins need Invitations and Roles and grants turned on.",
    "Until both are on for everyone, nobody can be invited or made an admin.",
  ],
} as const;

/**
 * While a switch adding an admin needs is off, this stands in for the ways to
 * add one and says which is missing. Who already is an admin is listed as
 * usual: a switch never hides who has access.
 */
function SwitchesFirst({ missing }: { missing: AdminSwitch[] }) {
  const [title, line] = missing.length > 1 ? NEEDS.both : NEEDS[missing[0]!];
  return (
    <Flash
      variant="info"
      className="mb-4"
      action={
        <Link
          href="/system/feature-switches"
          className={buttonClass("default")}
        >
          Open feature switches
        </Link>
      }
    >
      <span className="font-semibold">{title}</span>
      <span className="block">{line}</span>
    </Flash>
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
  // The first that applies: a position or an override on one, then a group,
  // an account type, and the person alone.
  const holders = sources.flatMap((s) => (s.kind === "role" ? [s.holder] : []));
  const position =
    holders.find((h) => h.kind === "position")?.name ??
    sources.flatMap((s) => (s.kind === "override" ? [s.positionName] : []))[0];
  if (position) return `Their role comes from being ${position}`;
  const group = holders.find((h) => h.kind === "group");
  if (group) return `Their role comes from the ${group.name} group`;
  const type = holders.find((h) => h.kind === "account-type");
  if (type) return `Their role comes from their account type, ${type.name}`;
  if (holders.some((h) => h.kind === "member")) {
    return "Their role was given to them directly";
  }
  return "Their role lets them change permissions";
}
