import { getRequestActor } from "@/server/request";
import { showProfile } from "../members/show-profile";

// "Your profile", from the account menu: the member's own profile, with
// nothing current in the menu (DESIGN.md › Member profile).
export const instant = false;
export default async function YourProfilePage() {
  return showProfile((await getRequestActor())?.memberId ?? null);
}
