import { requestVisit, requireSystemPage } from "@/server/system-page-access";
import { ChangePasswordForm } from "./change-password-form";

// Settings › Your account › Change password.
export const instant = false;
export default async function ChangePasswordPage() {
  await requireSystemPage("/system/settings/account/password");
  const { email } = await requestVisit();
  return <ChangePasswordForm email={email ?? ""} />;
}
