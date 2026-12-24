import { KeptPage } from "@/components/kept-page";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Page } from "@/app/(app)/_shell/page-frame";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadPnmClassChoice } from "@/server/members/pnm-class";
import { loadProfile } from "@/server/members/roster";
import { audienceNames, canEdit } from "@/server/profile-fields";
import { isOn } from "@/server/features/check";
import { notFoundOrKept } from "@/server/kept-page";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { listTerms } from "@/server/terms";
import { signInEmail } from "../../show-profile";
import { NoPermission } from "../../../settings/frame";
import { EditProfileForm, type Choice } from "./edit-form";

// Edit profile: the member's own, or anyone's for officers who manage the
// roster. Every profile field is on it, and so is the photo.
export const instant = false;
export default async function EditProfilePage({
  params,
}: PageProps<"/members/[id]/edit">) {
  await requireFeature("roster");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const viewer = await getRequestViewer();
  if (!viewer || (viewer.memberId !== id && !viewer.managesRoster)) {
    return (
      <KeptPage lost="not-allowed">
        <Page title="Edit profile" width="form">
          <NoPermission />
        </Page>
      </KeptPage>
    );
  }
  const db = getDb();
  const profile = await loadProfile(db, id, viewer);
  // A removed member's profile can't be edited until they're restored.
  if (!profile || profile.removed) return notFoundOrKept();
  const names = await audienceNames(
    db,
    profile.fields.map((f) => ({ ...f, shownTo: f.visibility })),
  );
  const isSelf = viewer.memberId === profile.id;
  const [pnmClass, terms] = viewer.managesRoster
    ? await Promise.all([loadPnmClassChoice(db, profile.id), listTerms(db)])
    : [null, []];
  const signIn = await signInEmail(profile.id, viewer.managesRoster);
  // Officers who may force a password reset change someone else's sign-in
  // email from here too, unless they can change permissions.
  const access = await getRequestAccess();
  const changer =
    !isSelf &&
    signIn &&
    !signIn.admin &&
    access &&
    can(access, "force-a-password-reset") &&
    (await isOn(db, "force-password-reset", access))
      ? signIn
      : null;
  const stored = (v: string): Choice =>
    v === "private" ? "only-me" : (v as Choice);
  return (
    <KeptPage>
      <Page title="Edit profile" width="form">
        <EditProfileForm
          memberId={profile.id}
          initials={profile.initials}
          name={profile.name}
          photoUrl={profile.photoUrl}
          firstName={profile.firstName}
          isSelf={isSelf}
          signsIn={signIn !== null}
          changer={changer}
          pnmClass={
            pnmClass && {
              ...pnmClass,
              terms: terms.map((t) => ({ id: t.id, name: t.name })),
            }
          }
          names={{
            firstName: profile.fullFirstName,
            middleName: profile.middleName ?? "",
            lastName: profile.lastName,
            preferredFirstName: profile.preferredFirstName ?? "",
          }}
          fields={profile.fields
            .filter((f) => f.key !== "name")
            .map((f) => ({
              id: f.id,
              key: f.key,
              name: f.name,
              kind: f.kind,
              options: f.options,
              value: f.value ?? "",
              choice: f.choice && stored(f.choice),
              visibility: stored(f.visibility),
              whoDecides: f.whoDecides,
              whoEdits: f.whoEdits,
              editable: canEdit(f, profile.id, viewer),
              audienceName: names[f.id],
            }))}
        />
      </Page>
    </KeptPage>
  );
}
