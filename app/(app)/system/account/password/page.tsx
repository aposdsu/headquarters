import { Page } from "../../../_shell/page-frame";
import { requestVisit, requireSystemPage } from "@/server/system-page-access";
import { ChangePasswordForm } from "./change-password-form";

// Your account › Change password.
export const instant = false;
export default async function ChangePasswordPage() {
  await requireSystemPage();
  const { email } = await requestVisit();
  return (
    <Page title="Change password" width="form">
      <ChangePasswordForm email={email ?? ""} />
    </Page>
  );
}
