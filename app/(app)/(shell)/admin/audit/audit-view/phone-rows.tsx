"use client";

import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { AuditRow } from "./audit-row";

/** Phones: a row each, the record and field, the change, then who and when. */
export function PhoneRows({
  rows,
  onOpen,
}: {
  rows: AuditRow[];
  onOpen: (row: AuditRow) => void;
}) {
  return (
    <ul className="divide-y divide-border-muted rounded-md border border-border-default bg-canvas">
      {rows.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            onClick={() => onOpen(r)}
            className="flex w-full flex-col gap-1 px-4 py-3 text-left focus-inside"
          >
            <span className={TYPE.itemTitle}>
              {r.field ? `${r.record}: ${r.field}` : r.record}
            </span>
            <span>
              {r.legacy || !r.action ? (
                r.summary.replace(/\.$/, "")
              ) : r.before && r.after ? (
                <>
                  {r.action}: {r.before} →{" "}
                  <span className="font-semibold">{r.after}</span>
                </>
              ) : r.after ? (
                <>
                  {r.action}: <span className="font-semibold">{r.after}</span>
                </>
              ) : r.before ? (
                `${r.action}: ${r.before}`
              ) : (
                r.action
              )}
            </span>
            <span className={cn("text-fg-muted", TYPE.small)}>
              {r.person} · {r.time}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
