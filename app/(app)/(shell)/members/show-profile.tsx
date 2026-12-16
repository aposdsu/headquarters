import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadProfile } from "@/server/members/roster";
import { audienceNames } from "@/server/profile-fields";
import { profileFamily } from "@/server/family-tree";
import { isOn } from "@/server/features/check";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { accounts, signInMethods, members } from "@/server/db/schema";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getPendingEmailChange, hasGoogleSignIn } from "@/server/email-change";
import { and, eq } from "drizzle-orm";
import type { SignInEmail } from "./change-sign-in-email";
import { MemberProfile } from "./profile";
import { MemberTimeline } from "./timeline";

/** A member's profile page, for `/members/{id}` and the member's own `/profile`. */
export async function showProfile(memberId: string | null) {
  await requireFeature("roster");
  const id = z.uuid().safeParse(memberId);
  if (!id.success) notFound();
  const viewer = await getRequestViewer();
  if (!viewer) notFound();
  const profile = await loadProfile(getDb(), id.data, viewer);
  if (!profile) notFound();
  // Officers who may force a reset see it on other members' profiles.
  const access = await getRequestAccess();
  let forceReset:
    { googleOnly: boolean; signIn: SignInEmail | null } | undefined;
  if (
    access &&
    access.memberId !== profile.id &&
    can(access, "force-a-password-reset") &&
    (await isOn(getDb(), "force-password-reset", access))
  ) {
    const [password] = await getDb()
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
    };
  }
  // Their permissions: your own, or anyone's if you can change them.
  const permissionsHref =
    access &&
    (access.memberId === profile.id || can(access, "change-permissions")) &&
    (await isOn(getDb(), "roles-and-grants", access))
      ? `/members/${profile.id}/permissions`
      : undefined;
  const timelineOn = await isOn(getDb(), "member-timeline", access);
  return (
    <MemberProfile
      permissionsHref={permissionsHref}
      family={
        access && (await isOn(getDb(), "family-tree", access))
          ? await profileFamily(getDb(), profile.id)
          : undefined
      }
      forceReset={forceReset}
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
      audienceNames={await audienceNames(getDb(), profile.fields)}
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
