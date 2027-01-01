"use client";

import Link from "next/link";
import { EntryDetails } from "@/components/log/entry-panel";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { AuditRow, NOT_KEPT } from "./audit-row";

/** All of one entry: what it changed, then the other changes to its record. */
export function EntryBody({
  entry,
  others,
  onOpen,
}: {
  entry: AuditRow;
  others: AuditRow[] | null;
  onOpen: (id: string) => void;
}) {
  const fact = (label: string, value: string | null, mono = false) =>
    value ? [{ label, value, mono }] : [];
  return (
    <div className="flex flex-col gap-6">
      <EntryDetails
        rows={[
          ...fact("Time", entry.timeFull),
          ...fact("Person", entry.person),
          ...fact("Role", entry.role),
          ...fact("Action", entry.action),
          ...fact("Type", entry.type),
          {
            label: "Record",
            value: entry.href ? (
              <Link href={entry.href} className="text-link">
                {entry.record}
              </Link>
            ) : entry.recordGone ? (
              `${entry.record} (deleted)`
            ) : (
              entry.record
            ),
          },
          ...fact("Field", entry.field),
          ...fact("Before", entry.withheld ? NOT_KEPT : entry.before),
          ...fact("After", entry.withheld ? NOT_KEPT : entry.after),
          ...fact("Entry ID", entry.id, true),
        ]}
      />
      <section>
        <h3 className={cn("mb-2", TYPE.itemTitle)}>
          Other changes to {entry.record}
        </h3>
        {others === null ? null : others.length === 0 ? (
          <p className="text-fg-muted">None.</p>
        ) : (
          <ul className="divide-y divide-border-muted rounded-md border border-border-default">
            {others.map((o) => (
              <li key={o.id}>
                <button
                  type="button"
                  onClick={() => onOpen(o.id)}
                  className="flex min-h-11 w-full flex-col px-4 py-2 text-left focus-inside hover:bg-control-hover"
                >
                  <span>
                    {o.legacy || !o.action
                      ? o.summary.replace(/\.$/, "")
                      : `${o.action}${o.field ? `: ${o.field}` : ""}`}
                  </span>
                  <span
                    className={cn("text-fg-muted tabular-nums", TYPE.small)}
                  >
                    {o.time}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
