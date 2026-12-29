import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import {
  confirmedUntil,
  ownSignIn,
  systemSealKey,
} from "@/server/system-admin-account";
import { pendingEmailOf } from "@/server/system-admin-email";
import { requestVisit, requireSystemPage } from "@/server/system-page-access";
import { Page } from "../../_shell/page-frame";
import { SigningIn } from "./signing-in";
import { YourName } from "./your-name";

// The system admin's own account: the name they show by, and everything
// about how they sign in. Nowhere else changes it.
export const instant = false;
export default async function YourAccountPage() {
  await requireSystemPage();
  const { id, sessionId, firstName, lastName } = await requestVisit();
  const db = getDb();
  const [signIn, { timeZone }, pending, confirmed] = await Promise.all([
    id ? ownSignIn(db, id, await systemSealKey()) : null,
    getChapterSettings(db),
    id ? pendingEmailOf(db, id) : null,
    id && sessionId ? confirmedUntil(db, { id, sessionId }) : null,
  ]);
  return (
    <Page title="Your account" width="form">
      <div className="flex flex-col gap-4 lg:gap-6">
        <YourName
          saved={{ firstName: firstName ?? "", lastName: lastName ?? "" }}
        />
        {signIn && (
          <SigningIn
            email={signIn.email}
            passwordChanged={
              signIn.passwordChangedAt
                ? `Changed ${formatChapterTime(signIn.passwordChangedAt, timeZone, "MMM d, yyyy")}`
                : null
            }
            codesLeft={signIn.backupCodesLeft}
            pendingEmail={pending}
            confirmedUntil={confirmed?.toISOString() ?? null}
          />
        )}
      </div>
    </Page>
  );
}
