import { getAccountSettings } from "@/server/account-settings";
import { getDb } from "@/server/db";
import { getGoogleSignIn } from "@/server/google/sign-in";
import { getRequestActor } from "@/server/request";
import { ChangePasswordForm } from "./change-password-form";

// Settings › You › Account › Change password, a form page opened from the
// Account group. A member with no password sets one here instead.
export const instant = false;

export default async function ChangePasswordPage() {
  const actor = await getRequestActor();
  const account = actor && (await getAccountSettings(getDb(), actor.memberId));
  if (!account) return null;
  return (
    <ChangePasswordForm
      email={account.email}
      hasPassword={account.hasPassword}
      hasGoogle={Boolean(await getGoogleSignIn(getDb(), actor.memberId))}
    />
  );
}
