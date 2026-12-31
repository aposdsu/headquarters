import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { blogImpact } from "@/server/blog/read";
import { getDb } from "@/server/db";
import { emailNow } from "@/server/email/now";
import { requireFeature } from "@/server/features/page";
import { ownMissingFieldNames } from "@/server/missing-fields";
import { loadBounces } from "@/server/members/email-bounces";
import { loadProfile } from "@/server/members/roster";
import { resetOffer } from "@/server/forced-reset";
import { lostStatuses, mayOpenRemoved } from "@/server/members/removal";
import { givesPermissions } from "@/server/members/sign-in-guard";
import { whoCanChangePermissions } from "@/server/permissions/last-admin";
import { audienceNames } from "@/server/profile-fields";
import { profileFamily } from "@/server/family-tree";
import { isOn } from "@/server/features/check";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { accounts, members } from "@/server/db/schema";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getPendingEmailChange, hasGoogleSignIn } from "@/server/email-change";
import { twoStepResetOffer } from "@/server/two-step";
import { eq } from "drizzle-orm";
import type { SignInEmail } from "./change-sign-in-email";
import type { ForceResetOffer } from "./member-menu";
import type { RemoveOffer } from "./remove-member";
import type { DeleteOffer } from "./delete-account";
import { DeletedProfile, MemberProfile } from "./profile";
import { viewMemberProgress } from "@/server/actions/progress";
import { MemberTimeline } from "./timeline";
import { MemberRoles } from "../roles/member-roles";
import { listAdmins } from "@/server/roles";
import { rolesGivenTo } from "@/server/roles-held";
import { termForToday } from "@/server/terms";

/** A member's profile page, for `/members/{id}` and the member's own `/profile`. */
export async function showProfile(memberId: string | null) {
  await requireFeature("roster");
  const id = z.uuid().safeParse(memberId);
  if (!id.success) notFound();
  const viewer = await getRequestViewer();
  if (!viewer) notFound();
  const db = getDb();
  const profile = await loadProfile(db, id.data, viewer);
  if (!profile) notFound();
  const access = await getRequestAccess();
  const other = !!access && access.memberId !== profile.id;
  const mayRemove =
    !!access &&
    other &&
    can(access, "remove-members") &&
    (await isOn(db, "remove-members", access));
  const mayDelete =
    !!access &&
    other &&
    can(access, "delete-an-account") &&
    (await isOn(db, "remove-members", access));
  // A removed member's profile is for officers who manage the roster, remove
  // members or delete accounts; to everyone else it doesn't exist.
  if (profile.removed && !(access && (await mayOpenRemoved(db, access)))) {
    notFound();
  }
  const { timeZone } = await getChapterSettings(db);
  if (profile.deletedAt) {
    return (
      <DeletedProfile
        on={formatChapterTime(profile.deletedAt, timeZone, "MMM d")}
      />
    );
  }

  // The "…" menu's items, each with its permission and switch, and none for
  // a removed member until they're restored.
  const bounce = viewer.managesRoster
    ? (await loadBounces(db, profile.id)).get(profile.id)
    : undefined;
  let forceReset: ForceResetOffer | undefined;
  if (
    access &&
    other &&
    !profile.removed &&
    can(access, "force-a-password-reset") &&
    (await isOn(db, "force-password-reset", access))
  ) {
    forceReset = {
      ...(await resetOffer(db, profile.id)),
      signIn: await signInEmail(profile.id, viewer.managesRoster),
      twoStep: await twoStepResetOffer(db, profile.id),
      email: await emailNow(),
    };
  }
  // Their permissions: your own, or anyone's if you can change them.
  const permissionsHref =
    access &&
    (access.memberId === profile.id ||
      can(access, "change-permissions") ||
      can(access, "assign-roles")) &&
    (await isOn(getDb(), "roles-and-grants", access))
      ? `/members/${profile.id}/permissions`
      : undefined;
  let remove: RemoveOffer | undefined;
  if (mayRemove && !profile.removed) {
    const who = await whoCanChangePermissions(db);
    remove = { lastAdmin: who.size === 1 && who.has(profile.id) };
  }
  // Someone already removed can still have their account deleted.
  let deleteAccount: DeleteOffer | undefined;
  if (mayDelete) {
    const [who, blogOn] = await Promise.all([
      whoCanChangePermissions(db),
      isOn(db, "blog", access),
    ]);
    deleteAccount = {
      removed: profile.removed !== null,
      blog: blogOn ? await blogImpact(db, profile.id) : undefined,
      lastAdmin: who.size === 1 && who.has(profile.id),
    };
  }
  // Roles assigned directly, for someone who can assign them, on someone else's profile.
  let rolesBox: ReactNode;
  let roleMenu: { admin: boolean; lastAdmin: boolean } | undefined;
  if (
    other &&
    !profile.removed &&
    access &&
    can(access, "assign-roles") &&
    (await isOn(db, "roles-and-grants", access))
  ) {
    const term = await termForToday(db);
    const [who, held] = await Promise.all([
      whoCanChangePermissions(db),
      term ? rolesGivenTo(db, term.id, { kind: "member", id: profile.id }) : [],
    ]);
    const admin = (await listAdmins(db)).some((a) => a.memberId === profile.id);
    const lastAdmin = who.size === 1 && who.has(profile.id);
    roleMenu = { admin, lastAdmin };
    rolesBox = (
      <MemberRoles
        member={{ id: profile.id, name: profile.name }}
        roles={held}
        admin={admin}
        lastAdmin={lastAdmin}
      />
    );
  }
  const timelineOn = await isOn(getDb(), "member-timeline", access);
  // Shown to the member and the officers allowed to read it; the read says who.
  const progress = await viewMemberProgress(db, access, {
    memberId: profile.id,
  });
  return (
    <MemberProfile
      permissionsHref={permissionsHref}
      roles={rolesBox}
      roleMenu={roleMenu}
      canMessage={
        other && !profile.removed && (await isOn(db, "messages", access))
      }
      family={
        access && (await isOn(getDb(), "family-tree", access))
          ? ((await profileFamily(getDb(), profile.id, access.memberId)) ??
            undefined)
          : undefined
      }
      forceReset={forceReset}
      bouncedOn={bounce?.on}
      remove={remove}
      deleteAccount={deleteAccount}
      removed={
        profile.removed && {
          on: formatChapterTime(profile.removed.at, timeZone, "MMM d"),
          by: profile.removed.by,
          canRestore: mayRemove,
          sharing: await isOn(db, "calendar-sharing", access ?? null),
          lost: mayRemove
            ? ((await lostStatuses(db, access)).get(profile.id) ?? null)
            : null,
        }
      }
      progress={progress.ok ? progress.data : undefined}
      missingFields={
        viewer.memberId === profile.id && !profile.removed
          ? await ownMissingFieldNames(db, profile.id)
          : undefined
      }
      timeline={
        timelineOn && (
          <MemberTimeline
            // A new member's page starts collapsed, with no dialog open.
            key={profile.id}
            memberId={profile.id}
            firstName={profile.firstName}
            managesRoster={viewer.managesRoster}
          />
        )
      }
      profile={profile}
      viewer={{
        isSelf: viewer.memberId === profile.id,
        managesRoster: viewer.managesRoster,
      }}
      audienceNames={await audienceNames(db, profile.fields)}
    />
  );
}

/** A member's sign-in email, for an officer changing it; null without an account. */
export async function signInEmail(
  memberId: string,
  managesRoster: boolean,
): Promise<SignInEmail | null> {
  const db = getDb();
  const [account] = await db
    .select({
      id: accounts.id,
      email: accounts.email,
      record: members.email,
    })
    .from(members)
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(eq(members.id, memberId));
  if (!account) return null;
  const [google, waiting, { timeZone }, admin, bounces] = await Promise.all([
    hasGoogleSignIn(db, account.id),
    getPendingEmailChange(db, memberId),
    getChapterSettings(db),
    givesPermissions(db, memberId),
    loadBounces(db, memberId),
  ]);
  const bounce = bounces.get(memberId);
  return {
    current: account.email,
    record:
      account.record?.toLowerCase() === account.email.toLowerCase()
        ? null
        : account.record,
    admin,
    google,
    bounce: bounce ? { ...bounce, canMarkWorking: managesRoster } : null,
    waiting: waiting && {
      email: waiting.email,
      sentOn: formatChapterTime(waiting.sentAt, timeZone, "MMM d"),
    },
  };
}
