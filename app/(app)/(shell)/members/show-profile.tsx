import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadProfile } from "@/server/members/roster";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { MemberProfile } from "./profile";

/** A member's profile page, for `/members/{id}` and the member's own `/profile`. */
export async function showProfile(memberId: string | null) {
  await requireFeature("roster");
  const id = z.uuid().safeParse(memberId);
  if (!id.success) notFound();
  const [actor, access, profile] = await Promise.all([
    getRequestActor(),
    getRequestAccess(),
    loadProfile(getDb(), id.data),
  ]);
  if (!profile) notFound();
  return (
    <MemberProfile
      profile={profile}
      viewer={{
        isSelf: actor?.memberId === profile.id,
        managesRoster: !!access && can(access, "manage-the-roster"),
      }}
    />
  );
}
