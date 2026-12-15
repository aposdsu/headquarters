import { showProfile } from "../show-profile";

// A member's profile, with Members current in the menu.
export const instant = false;
export default async function MemberProfilePage({
  params,
}: PageProps<"/members/[id]">) {
  return showProfile((await params).id);
}
