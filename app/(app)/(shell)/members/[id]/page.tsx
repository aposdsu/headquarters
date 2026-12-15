import { showProfile } from "../show-profile";

// A member's profile (DESIGN.md › Member profile), with Members current.
export const instant = false;
export default async function MemberProfilePage({
  params,
}: PageProps<"/members/[id]">) {
  return showProfile((await params).id);
}
