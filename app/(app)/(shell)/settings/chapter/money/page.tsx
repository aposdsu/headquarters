import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getRequestAccess } from "@/server/request";
import { getVenmoAccount, setsVenmo } from "@/server/store";
import { KeptPage } from "@/components/kept-page";
import { NoPermission } from "../../frame";
import { MoneyForm } from "./money-form";

// Settings › Chapter › Money: the chapter's Venmo account, which members pay
// store orders and dues to. It shows while either switch is on.
export const instant = false;

export default async function MoneySettingsPage() {
  await connection();
  const [db, access] = [getDb(), await getRequestAccess()];
  if (!access) notFound();
  if (!(await isOn(db, "dues", access)) && !(await isOn(db, "store", access)))
    notFound();
  if (!(await setsVenmo(db, access))) {
    return (
      <KeptPage lost="not-allowed">
        <NoPermission />
      </KeptPage>
    );
  }
  return (
    <KeptPage>
      <MoneyForm saved={(await getVenmoAccount(db)) ?? ""} />
    </KeptPage>
  );
}
