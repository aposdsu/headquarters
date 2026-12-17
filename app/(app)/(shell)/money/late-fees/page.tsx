import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { listMoneyTerms, loadAccounts, loadDuesAndFees } from "@/server/dues";
import { requireFeature } from "@/server/features/page";
import { getLateFeeSettings } from "@/server/late-fees";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { termForToday } from "@/server/terms";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { NeedsJavaScript } from "../needs-javascript";
import { LateFeesForm } from "./late-fees-form";

// Late fees: turning automatic late fees on or off, with their amount and
// grace period. They apply to dues only, from this term's on.
export const instant = false;

const SUB = "For dues only. One-off fees and store orders never get late fees.";

export default async function LateFeesPage() {
  await requireFeature("dues");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-dues-and-fees")) {
    return (
      <Page title="Late fees" width="form">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [settings, chapter, term, terms] = await Promise.all([
    getLateFeeSettings(db),
    getChapterSettings(db),
    termForToday(db),
    listMoneyTerms(db),
  ]);
  const moneyTerm = terms.find((t) => t.id === term?.id) ?? null;
  // This term's dues, and how many members still owe them, for the line
  // under the fields and the confirmation.
  const dues = moneyTerm
    ? await (async () => {
        const [{ dueOn }, accounts] = await Promise.all([
          loadDuesAndFees(db, moneyTerm.id),
          loadAccounts(db),
        ]);
        return dueOn
          ? {
              name: moneyTerm.name,
              dueOn,
              owing: [...accounts.values()].filter((a) =>
                a.charges.some(
                  (c) =>
                    c.kind === "dues" &&
                    c.termId === moneyTerm.id &&
                    c.paidCents < c.amountCents,
                ),
              ).length,
              covered:
                settings.enabled && settings.firstDueOn !== null
                  ? dueOn >= settings.firstDueOn
                  : null,
            }
          : null;
      })()
    : null;

  return (
    <Page title="Late fees" width="form" sub={SUB}>
      <NeedsJavaScript />
      <LateFeesForm
        // Turned off, the form starts afresh: no amount, and a 7-day grace.
        saved={
          settings.enabled
            ? {
                enabled: true,
                cents: settings.cents,
                graceDays: settings.graceDays,
              }
            : { enabled: false, cents: null, graceDays: 7 }
        }
        dues={dues}
        today={chapterToday(chapter.timeZone)}
        back={`/money?tab=dues-and-fees${moneyTerm ? `&term=${moneyTerm.slug}` : ""}`}
      />
    </Page>
  );
}
