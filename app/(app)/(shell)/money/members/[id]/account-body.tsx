import { isUuid } from "@/lib/uuid";
import type { ReactNode } from "react";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { chargeLabel } from "@/lib/due-label";
import { money } from "@/lib/money";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import {
  chargeKey,
  duesOverpaid,
  getAccount,
  getMoneyMember,
  historyStart,
  payableCharges,
  unpaid,
  type Payment,
} from "@/server/dues";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { listUnpaidOrders, runsStore } from "@/server/store";
import { openDuesTaskTerms } from "@/server/tasks";
import { termForToday } from "@/server/terms";
import { DetailGrid } from "../../../groups/parts";
import { FeeMenu, PaymentMenu } from "../../dialogs";
import { HistoryBox, ToPayBox } from "../../parts";
import { DuesChangeMenu } from "../../change-dues";
import { AccountSide } from "./side";
import { storeOrderRows } from "../../../owe/store-rows";

// A member's account, for the Treasurer: what they owe and their history as
// they see it, with each payment and fee's "…", and Record payment and Add
// fee for this member. Their store orders not paid show in To pay too, read
// only: they're marked paid in the store. For its own page, and for the
// details panel beside Notifications, where it's arranged as on phones.

/**
 * The member's name and their account; "no-permission" for someone who can't
 * manage dues and fees; null when there's no such member.
 */
export async function accountPage(
  id: string,
  { narrow = false }: { narrow?: boolean } = {},
): Promise<{ title: string; body: ReactNode } | "no-permission" | null> {
  await requireFeature("dues");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-dues-and-fees")) return "no-permission";
  if (!isUuid(id)) return null;
  const db = getDb();
  const term = await termForToday(db);
  const [person, account, settings, from, profiles, orders, duesTasks] =
    await Promise.all([
      getMoneyMember(db, id, term?.id ?? null),
      getAccount(db, id),
      getChapterSettings(db),
      historyStart(db, term?.id ?? null),
      isOn(db, "roster", access),
      listUnpaidOrders(db, { memberId: access.memberId }, id),
      openDuesTaskTerms(db, access),
    ]);
  const others = storeOrderRows(orders, {
    member: false,
    runsStore: runsStore(access),
  });
  if (!person) return null;
  const today = chapterToday(settings.timeZone);
  const overdue = unpaid(account).some(
    (c) => chargeLabel(c, today) === "Overdue",
  );
  const member = {
    id,
    name: person.name,
    firstName: person.firstName,
    initials: person.initials,
    detail: person.status ?? "",
    owedCents: account.owedCents,
    charges: payableCharges(account),
    storeOrder: others.length > 0,
  };
  const overpaid = duesOverpaid(account);
  // The history goes back to the payments the flash says to change, even when
  // they're from before last term.
  const historyFrom = account.payments
    .filter(
      (p) =>
        p.charge?.kind === "dues" &&
        overpaid.some((o) => o.termId === p.charge!.id),
    )
    .reduce((day, p) => (p.paidOn < day ? p.paidOn : day), from);
  // What's left on a payment's charge, besides the payment itself: below zero
  // when the charge is paid past, or no longer theirs.
  const editable = (p: Payment) => {
    const toward = p.charge;
    const on =
      toward && account.charges.find((c) => chargeKey(c) === chargeKey(toward));
    return {
      ...p,
      leftCents: on ? on.amountCents - on.paidCents : -p.amountCents,
      hasDuesTask: toward?.kind === "dues" && duesTasks.has(toward.id),
    };
  };
  // Each term's dues, as Change dues reads them.
  const dues = account.charges.flatMap((c) =>
    c.kind === "dues" && c.usualCents !== null
      ? [
          {
            termId: c.termId,
            name: c.name,
            accountType: c.accountType ?? "",
            usualCents: c.usualCents,
            amountCents: c.amountCents,
            paidCents: c.paidCents,
            hasDuesTask: duesTasks.has(c.termId),
          },
        ]
      : [],
  );
  const changeable = dues.filter((d) => d.paidCents < d.amountCents);
  const fee = (c: (typeof account.charges)[number]) => (
    <FeeMenu
      member={member}
      fee={{
        id: c.id,
        name: c.name,
        amountCents: c.amountCents,
        dueOn: c.dueOn,
        members: 1,
        paid:
          c.paidCents > 0
            ? { members: 1, cents: c.paidCents, name: person.name }
            : null,
      }}
    />
  );

  const body = (
    <DetailGrid
      narrow={narrow}
      head={
        <>
          <div className="flex flex-wrap gap-2">
            {person.status && <StatusLabel>{person.status}</StatusLabel>}
            {overdue && <StatusLabel variant="danger">Overdue</StatusLabel>}
          </div>
          {overpaid.length > 0 && (
            <Flash variant="attention" className="mt-3">
              {overpaid
                .map(
                  (o) =>
                    `${person.name} has paid ${money(o.cents)} more toward ${o.name} than they owe.`,
                )
                .join(" ")}{" "}
              Give it back outside the app, then change their payments to match.
            </Flash>
          )}
        </>
      }
      side={
        <AccountSide
          member={member}
          email={person.email}
          status={person.status}
          profile={profiles && person.hasProfile ? `/members/${id}` : null}
          deleted={!person.hasProfile}
          today={today}
          changeable={changeable}
          storeCents={others.reduce((sum, r) => sum + r.amountCents, 0)}
        />
      }
      main={
        <>
          <ToPayBox
            account={account}
            others={others}
            today={today}
            menu={fee}
          />
          <HistoryBox
            account={account}
            from={historyFrom}
            officer
            feeMenu={fee}
            changeMenu={(c) => {
              const d = dues.find((x) => x.termId === c.termId);
              return (
                d && (
                  <DuesChangeMenu
                    member={member}
                    dues={d}
                    canPutBack={person.hasProfile}
                  />
                )
              );
            }}
            paymentMenu={(p) => (
              <PaymentMenu
                member={member}
                payment={editable(p)}
                today={today}
              />
            )}
          />
        </>
      }
    />
  );
  return { title: person.name, body };
}
