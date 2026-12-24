import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { alertSummary, METER_LABELS } from "@/lib/alerts";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import {
  getAlertSettings,
  ownerAddresses,
  shownMeters,
} from "@/server/meter-alerts";
import { alertPeople } from "../people";
import { AdvisorForm } from "./advisor-form";
import { requireSystemPage } from "@/server/system-page-access";

// The system admin's usage alerts, one row per meter.
export const instant = false;
export default async function AlertsPage() {
  await requireSystemPage("/system/settings/alerts");
  // Read when the page is served, not when it is built.
  await connection();
  const db = getDb();
  const [alerts, meters, people, owners] = await Promise.all([
    getAlertSettings(db),
    shownMeters(db),
    alertPeople(db),
    ownerAddresses(db),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  return (
    <div className="flex flex-col gap-4">
      <section
        aria-labelledby="alerts-box"
        className="overflow-hidden rounded-md border border-border-default"
      >
        <h3
          id="alerts-box"
          className="border-b border-border-default bg-canvas-subtle px-4 py-3 font-semibold"
        >
          Alerts
        </h3>
        <ul>
          {meters.map((meter) => {
            const alert = alerts[meter];
            return (
              <li
                key={meter}
                className="border-border-muted not-first:border-t"
              >
                <Link
                  href={`/system/settings/alerts/${meter}`}
                  className="flex min-h-14 flex-wrap items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
                >
                  <span className="min-w-20 flex-1">
                    <span className={cn("block", TYPE.itemTitle)}>
                      {METER_LABELS[meter]}
                    </span>
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      {alertSummary(
                        alert,
                        alert.memberIds.flatMap((id) => names.get(id) ?? []),
                      )}
                    </span>
                  </span>
                  <StatusLabel variant={alert.on ? "success" : "default"}>
                    {alert.on ? "On" : "Off"}
                  </StatusLabel>
                  <ChevronRight
                    aria-hidden
                    className="size-4 shrink-0 text-fg-muted"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      <AdvisorForm saved={owners.advisor.join(", ")} />
    </div>
  );
}
