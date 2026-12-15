import { notFound } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadProfile } from "@/server/members/roster";
import { audienceNames } from "@/server/profile-fields";
import { getRequestViewer } from "@/server/request";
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
  return (
    <MemberProfile
      profile={profile}
      viewer={{
        isSelf: viewer.memberId === profile.id,
        managesRoster: viewer.managesRoster,
      }}
      audienceNames={await audienceNames(getDb(), profile.fields)}
    />
  );
}
