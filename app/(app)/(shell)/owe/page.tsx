import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import {
  getWhatIOwe,
  historyStart,
  treasurerName,
  unpaid,
} from "@/server/dues";
import { requireFeature } from "@/server/features/page";
import { getRequestActor } from "@/server/request";
import { getVenmoAccount, listUnpaidOrders } from "@/server/store";
import { termForToday } from "@/server/terms";
import { Page } from "../../_shell/page-frame";
import { HistoryBox, ToPayBox } from "../money/parts";
import { DueDates, HowToPay } from "./payment-details";
import { storeOrderRows } from "./store-rows";

// What I owe: a member's own dues and fees still to pay, then their store
// orders not paid, and their history. Members pay the Treasurer outside HQ;
// payments show once recorded, and orders once marked paid in the store.
// Only the signed-in member's own account is ever read here.
export const instant = false;

export default async function WhatIOwePage() {
  await requireFeature("dues");
  const actor = await getRequestActor();
  if (!actor) return null;
  const db = getDb();
  const [account, settings, term, orders, venmo] = await Promise.all([
    getWhatIOwe(db, actor),
    getChapterSettings(db),
    termForToday(db),
    listUnpaidOrders(db, actor, actor.memberId),
    getVenmoAccount(db),
  ]);
  const [treasurer, from] = await Promise.all([
    term ? treasurerName(db, term.id) : null,
    historyStart(db, term?.id ?? null),
  ]);
  const today = chapterToday(settings.timeZone);
  const owes = account.owedCents > 0;
  const due = unpaid(account);

  return (
    <Page title="What I owe" width="list">
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_var(--side-column)] lg:gap-x-6">
        {owes && (
          <aside
            aria-label="Payment details"
            className="grid min-w-0 grid-cols-1 items-start gap-4 md:grid-cols-2 lg:col-start-2 lg:row-start-1 lg:grid-cols-1"
          >
            <HowToPay
              owedCents={account.owedCents}
              treasurer={treasurer}
              venmo={venmo}
              lateFee={due.some((c) => c.kind === "late-fee")}
              storeOrder={orders.length > 0}
            />
            <DueDates charges={due} today={today} />
          </aside>
        )}
        <div className="flex min-w-0 flex-col lg:col-start-1 lg:row-start-1">
          <ToPayBox
            account={account}
            others={storeOrderRows(orders, { member: true, venmo: !!venmo })}
            today={today}
          />
          <div className="mt-4 md:mt-6">
            <HistoryBox account={account} from={from} />
          </div>
        </div>
      </div>
    </Page>
  );
}
