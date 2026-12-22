import { notFound } from "next/navigation";
import { z } from "zod";
import { blogImpact } from "@/server/blog/read";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadProfile } from "@/server/members/roster";
import { removalImpact } from "@/server/members/removal";
import { whoCanChangePermissions } from "@/server/permissions/last-admin";
import { audienceNames } from "@/server/profile-fields";
import { profileFamily } from "@/server/family-tree";
import { isOn } from "@/server/features/check";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { accounts, signInMethods, members } from "@/server/db/schema";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getPendingEmailChange, hasGoogleSignIn } from "@/server/email-change";
import { twoStepResetOffer } from "@/server/two-step";
import { and, eq } from "drizzle-orm";
import type { SignInEmail } from "./change-sign-in-email";
import type { ForceResetOffer } from "./member-menu";
import type { RemoveOffer } from "./remove-member";
import type { DeleteOffer } from "./delete-account";
import { DeletedProfile, MemberProfile } from "./profile";
import { viewMemberProgress } from "@/server/actions/progress";
import { MemberTimeline } from "./timeline";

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
  if (profile.removed && !viewer.managesRoster && !mayRemove && !mayDelete) {
    notFound();
  }
  const { timeZone } = await getChapterSettings(db);
  if (profile.deletedAt) {
    return (
      <DeletedProfile
        name={profile.name}
        initials={profile.initials}
        on={formatChapterTime(profile.deletedAt, timeZone, "MMM d")}
      />
    );
  }

  // The "…" menu's items, each with its permission and switch, and none for
  // a removed member until they're restored.
  let forceReset: ForceResetOffer | undefined;
  if (
    access &&
    other &&
    !profile.removed &&
    can(access, "force-a-password-reset") &&
    (await isOn(db, "force-password-reset", access))
  ) {
    const [password] = await db
      .select({ id: signInMethods.id })
      .from(members)
      .innerJoin(
        signInMethods,
        and(
          eq(signInMethods.userId, members.accountId),
          eq(signInMethods.providerId, "credential"),
        ),
      )
      .where(eq(members.id, profile.id));
    forceReset = {
      googleOnly: !password,
      signIn: await signInEmail(profile.id),
      twoStep: await twoStepResetOffer(db, profile.id),
    };
  }
  // Their permissions: your own, or anyone's if you can change them.
  const permissionsHref =
    access &&
    (access.memberId === profile.id || can(access, "change-permissions")) &&
    (await isOn(getDb(), "roles-and-grants", access))
      ? `/members/${profile.id}/permissions`
      : undefined;
  let remove: RemoveOffer | undefined;
  if (mayRemove && !profile.removed) {
    const [impact, who] = await Promise.all([
      removalImpact(db, profile.id),
      whoCanChangePermissions(db),
    ]);
    remove = { impact, lastAdmin: who.size === 1 && who.has(profile.id) };
  }
  // Someone already removed can still have their account deleted.
  let deleteAccount: DeleteOffer | undefined;
  if (mayDelete) {
    const [impact, who, blogOn] = await Promise.all([
      profile.removed ? null : removalImpact(db, profile.id),
      whoCanChangePermissions(db),
      isOn(db, "blog", access),
    ]);
    deleteAccount = {
      impact,
      blog: blogOn ? await blogImpact(db, profile.id) : undefined,
      lastAdmin: who.size === 1 && who.has(profile.id),
    };
  }
  const timelineOn = await isOn(getDb(), "member-timeline", access);
  // Shown to the member and the officers allowed to read it; the read says who.
  const progress = await viewMemberProgress(db, access, {
    memberId: profile.id,
  });
  return (
    <MemberProfile
      permissionsHref={permissionsHref}
      family={
        access && (await isOn(getDb(), "family-tree", access))
          ? await profileFamily(getDb(), profile.id)
          : undefined
      }
      forceReset={forceReset}
      remove={remove}
      deleteAccount={deleteAccount}
      removed={
        profile.removed && {
          on: formatChapterTime(profile.removed.at, timeZone, "MMM d"),
          by: profile.removed.by,
          canRestore: mayRemove,
        }
      }
      progress={progress.ok ? progress.data : undefined}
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
): Promise<SignInEmail | null> {
  const db = getDb();
  const [account] = await db
    .select({ id: accounts.id, email: accounts.email })
    .from(members)
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(eq(members.id, memberId));
  if (!account) return null;
  const [google, waiting, { timeZone }] = await Promise.all([
    hasGoogleSignIn(db, account.id),
    getPendingEmailChange(db, memberId),
    getChapterSettings(db),
  ]);
  return {
    current: account.email,
    google,
    waiting: waiting && {
      email: waiting.email,
      sentOn: formatChapterTime(waiting.sentAt, timeZone, "MMM d"),
    },
  };
}
