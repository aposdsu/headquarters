import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { Meter } from "@/lib/alerts";
import { getDb } from "@/server/db";
import {
  getAlertSettings,
  ownerAddresses,
  shownMeters,
} from "@/server/meter-alerts";
import { alertPeople } from "../../people";
import { AlertForm } from "./alert-form";
import { requireSystemPage } from "@/server/system-page-access";

// One meter's alert: on or off, its levels and who gets it.
export const instant = false;
export default async function AlertPage({
  params,
}: {
  params: Promise<{ meter: string }>;
}) {
  await requireSystemPage("/system/settings/alerts/[meter]");
  await connection();
  const meter = (await params).meter as Meter;
  const db = getDb();
  if (!(await shownMeters(db)).includes(meter)) notFound();
  const [alerts, people, owners] = await Promise.all([
    getAlertSettings(db),
    alertPeople(db),
    ownerAddresses(db),
  ]);
  return (
    <AlertForm
      key={meter}
      meter={meter}
      saved={alerts[meter]}
      people={people}
      addresses={{
        me: owners.me.join(", "),
        advisor: owners.advisor.join(", "),
      }}
    />
  );
}
