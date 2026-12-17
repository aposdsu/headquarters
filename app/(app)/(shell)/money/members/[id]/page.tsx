import { notFound } from "next/navigation";
import { StatusLabel } from "@/components/ui/status-label";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import {
  dueLabel,
  getAccount,
  getMoneyMember,
  historyStart,
  unpaid,
} from "@/server/dues";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { termForToday } from "@/server/terms";
import { Page } from "../../../../_shell/page-frame";
import { DetailGrid } from "../../../groups/parts";
import { NoPermission } from "../../../settings/frame";
import { FeeMenu, PaymentMenu } from "../../dialogs";
import { HistoryBox, ToPayBox } from "../../parts";
import { AccountSide } from "./side";
import { NeedsJavaScript } from "../../needs-javascript";

// A member's account, for the Treasurer: what they owe and their history as
// they see it, with each payment and fee's "…", and Record payment and Add
// fee for this member.
export const instant = false;

type Props = { params: Promise<{ id: string }> };

export default async function MemberAccountPage({ params }: Props) {
  await requireFeature("dues");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-dues-and-fees")) {
    return (
      <Page title="Money" width="list">
        <NoPermission />
      </Page>
    );
  }
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const term = await termForToday(db);
  const [person, account, settings, from, profiles] = await Promise.all([
    getMoneyMember(db, id, term?.id ?? null),
    getAccount(db, id),
    getChapterSettings(db),
    historyStart(db, term?.id ?? null),
    isOn(db, "roster", access),
  ]);
  if (!person) notFound();
  const today = chapterToday(settings.timeZone);
  const overdue = unpaid(account).some(
    (c) => dueLabel(c.dueOn, today) === "Overdue",
  );
  const member = {
    id,
    name: person.name,
    firstName: person.firstName,
    initials: person.initials,
    detail: person.status ?? "",
    owedCents: account.owedCents,
  };
  const fee = (c: (typeof account.charges)[number]) => (
    <FeeMenu
      member={member}
      fee={{
        id: c.id,
        name: c.name,
        amountCents: c.amountCents,
        dueOn: c.dueOn,
        members: 1,
      }}
    />
  );

  return (
    <Page title={person.name} width="list">
      <NeedsJavaScript />
      <DetailGrid
        head={
          <div className="flex flex-wrap gap-2">
            {person.status && <StatusLabel>{person.status}</StatusLabel>}
            {overdue && <StatusLabel variant="danger">Overdue</StatusLabel>}
          </div>
        }
        side={
          <AccountSide
            member={member}
            email={person.email}
            status={person.status}
            profile={profiles ? `/members/${id}` : null}
            today={today}
          />
        }
        main={
          <>
            <ToPayBox account={account} today={today} menu={fee} />
            <HistoryBox
              account={account}
              from={from}
              feeMenu={fee}
              paymentMenu={(p) => (
                <PaymentMenu member={member} payment={p} today={today} />
              )}
            />
          </>
        }
      />
    </Page>
  );
}
