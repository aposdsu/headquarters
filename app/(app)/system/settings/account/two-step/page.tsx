import { requireSystemPage } from "@/server/system-page-access";
import { SetUpAgain } from "./set-up-again";

// Settings › Your account › Set up two-step sign-in again.
export const instant = false;
export default async function SetUpAgainPage() {
  await requireSystemPage("/system/settings/account/two-step");
  return <SetUpAgain />;
}
