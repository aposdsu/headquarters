import { notFound } from "next/navigation";
import { z } from "zod";
import { Page } from "@/app/(app)/_shell/page-frame";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadProfile } from "@/server/members/roster";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { NoPermission } from "../../../settings/frame";
import { EditProfileForm } from "./edit-form";

// Edit profile (DESIGN.md › Member profile › Editing): the member's own, or
// anyone's for officers who manage the roster. Photos and the chapter's own
// fields come with their tickets.
export const instant = false;
export default async function EditProfilePage({
  params,
}: PageProps<"/members/[id]/edit">) {
  await requireFeature("roster");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [actor, access] = await Promise.all([
    getRequestActor(),
    getRequestAccess(),
  ]);
  const allowed =
    actor?.memberId === id || (!!access && can(access, "manage-the-roster"));
  if (!allowed) {
    return (
      <Page title="Edit profile" width="form">
        <NoPermission />
      </Page>
    );
  }
  const profile = await loadProfile(getDb(), id);
  if (!profile) notFound();
  return (
    <Page title="Edit profile" width="form">
      <EditProfileForm
        memberId={profile.id}
        saved={{
          preferredFirstName: profile.preferredFirstName ?? "",
          pronouns: profile.pronouns ?? "",
          phone: profile.phone ?? "",
          birthdayMonth: profile.birthday ? String(profile.birthday.month) : "",
          birthdayDay: profile.birthday ? String(profile.birthday.day) : "",
        }}
      />
    </Page>
  );
}
