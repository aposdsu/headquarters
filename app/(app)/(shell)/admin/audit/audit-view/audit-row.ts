import type { AuditWords } from "@/server/audit-rows";

export type AuditRow = AuditWords & {
  /** The key of the group it's in; blank with no grouping. */
  group: string;
  time: string;
  timeFull: string;
  day: string;
  personFilter: string;
  recordKey: string;
  href: string | null;
  recordGone: boolean;
  /** From before values were kept: it has only its sentence. */
  legacy: boolean;
};

export const NOT_KEPT = "Not kept, to protect it";
/** What an entry's title says: "Changed Uploads: Document size", or its sentence. */
export const titleOf = (r: AuditRow) =>
  r.legacy || !r.action
    ? r.summary.replace(/\.$/, "")
    : `${r.action} ${r.record}${r.field ? `: ${r.field}` : ""}`;
