import { Page } from "../../../_shell/page-frame";
import { requireSystemPage } from "@/server/system-page-access";
import { SetUpAgain } from "./set-up-again";

// Your account › Set up two-step sign-in again.
export const instant = false;
export default async function SetUpAgainPage() {
  await requireSystemPage();
  return (
    <Page title="Set up two-step sign-in again" width="form">
      <SetUpAgain />
    </Page>
  );
}
