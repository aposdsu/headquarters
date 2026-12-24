import { eq } from "drizzle-orm";
import { maskEmail } from "@/lib/sign-in";
import { getAuth } from "@/server/auth";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { members, twoFactors } from "@/server/db/schema";
import { twoStepRule } from "@/server/two-step";
import { TwoStepBox } from "./two-step-box";

// Settings › Account's "Two-step sign-in" box. The system admin's rules
// decide it: with the member's rule Off there's no box.
export async function TwoStepSection({
  memberId,
  timeZone,
  googleOn,
}: {
  memberId: string;
  timeZone: string;
  /** Whether they can sign in with Google. */
  googleOn: boolean;
}) {
  const db = getDb();
  const [member] = await db
    .select({ accountId: members.accountId })
    .from(members)
    .where(eq(members.id, memberId));
  const accountId = member?.accountId;
  const rule = accountId && (await twoStepRule(db, accountId));
  if (!accountId || !rule || rule.level === "off") return null;
  const [row] = await db
    .select({ verified: twoFactors.verified, setUpAt: twoFactors.setUpAt })
    .from(twoFactors)
    .where(eq(twoFactors.userId, accountId));
  const codesLeft =
    rule.setUp && row
      ? (
          await getAuth().api.viewBackupCodes({
            body: { userId: accountId },
          })
        ).backupCodes.length
      : 0;
  return (
    <TwoStepBox
      required={rule.level === "required"}
      on={rule.setUp}
      app={rule.app}
      email={rule.email}
      to={maskEmail(rule.address)}
      appSetUpOn={
        rule.setUp && row?.verified
          ? formatChapterTime(row.setUpAt, timeZone, "MMM d")
          : null
      }
      codesLeft={codesLeft}
      googleOn={googleOn}
    />
  );
}
