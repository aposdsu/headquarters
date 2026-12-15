import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadProfile } from "@/server/members/roster";
import { audienceNames } from "@/server/profile-fields";
import { isOn } from "@/server/features/check";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { signInMethods, members } from "@/server/db/schema";
import { and, eq } from "drizzle-orm";
import { MemberProfile } from "./profile";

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
  let forceReset: { googleOnly: boolean } | undefined;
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
    forceReset = { googleOnly: !password };
  }
  return (
    <MemberProfile
      forceReset={forceReset}
      profile={profile}
      viewer={{
        isSelf: viewer.memberId === profile.id,
        managesRoster: viewer.managesRoster,
      }}
      audienceNames={await audienceNames(getDb(), profile.fields)}
    />
  );
}
