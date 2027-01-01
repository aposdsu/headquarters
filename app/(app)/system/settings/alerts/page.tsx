import { connection } from "next/server";
import { TYPE } from "@/components/ui/type";
import type { Meter } from "@/lib/alerts";
import { getDb } from "@/server/db";
import {
  getAlertRecipients,
  ownerAddresses,
  shownMeters,
} from "@/server/meter-alerts";
import { requireSystemPage } from "@/server/system-page-access";
import { cn } from "@/lib/utils";
import { alertPeople } from "../people";
import { AlertsForm } from "./alerts-form";

// What each alert does, to read and not to change.
const ALERTS: {
  meter: Meter | "backup";
  name: string;
  when: string;
  then: string;
}[] = [
  {
    meter: "database-hours",
    name: "Database hours",
    when: "At 50%, at 80%, and when the month is on pace to run out",
    then: "At the limit, the app stops for everyone until the 1st.",
  },
  {
    meter: "database-hours",
    name: "Data transfer",
    when: "At 50%, at 80%, and when the month is on pace to run out",
    then: "At the limit, the app stops for everyone until the 1st.",
  },
  {
    meter: "emails",
    name: "Emails sent today",
    when: "At 80%",
    then: "At the limit, emails wait and go out later.",
  },
  {
    meter: "jobs",
    name: "Jobs run today",
    when: "At 80%",
    then: "Past the limit, reminders and other timed work can run late.",
  },
  {
    meter: "storage",
    name: "Files stored",
    when: "At 80%",
    then: "Past the limit, storage starts to cost money.",
  },
  {
    meter: "messages",
    name: "Messages",
    when: "At 60% and 80%",
    then: "At the limit, private messages stop until the next day, or for storage until space is freed.",
  },
  {
    meter: "backup",
    name: "Backup",
    when: "When the last one is over 48 hours old",
    then: "Without a recent backup, lost data can't be put back.",
  },
];

// The system admin's usage alerts: who gets them, and what each one does.
export const instant = false;
export default async function AlertsPage() {
  await requireSystemPage();
  // Read when the page is served, not when it is built.
  await connection();
  const db = getDb();
  const [recipients, meters, people, owners] = await Promise.all([
    getAlertRecipients(db),
    shownMeters(db),
    alertPeople(db),
    ownerAddresses(db),
  ]);
  return (
    <AlertsForm
      savedPeople={recipients}
      savedEmail={owners.advisor.join(", ")}
      people={people}
    >
      <section
        aria-label="Alerts"
        className="mt-2 overflow-hidden rounded-md border border-border-default"
      >
        <h3 className="border-b border-border-default bg-canvas-subtle px-4 py-3 font-semibold">
          Always on
        </h3>
        <ul>
          {ALERTS.filter(
            (a) => a.meter === "backup" || meters.includes(a.meter),
          ).map((alert) => (
            <li
              key={alert.name}
              className="border-border-muted px-4 py-3 not-first:border-t"
            >
              <span className={cn("block", TYPE.itemTitle)}>{alert.name}</span>
              <span className={cn("block", TYPE.small)}>{alert.when}</span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {alert.then}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </AlertsForm>
  );
}
