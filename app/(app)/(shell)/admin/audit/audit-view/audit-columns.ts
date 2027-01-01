import type { LogColumn } from "@/components/log/log-table";
import type { AuditColumn, AuditGroup, AuditSort } from "@/server/audit-kinds";
import { AuditRow } from "./audit-row";

export const COLUMN_LABELS: Record<AuditColumn, string> = {
  time: "Time",
  person: "Person",
  role: "Role",
  action: "Action",
  type: "Type",
  record: "Record",
  field: "Field",
  before: "Before",
  after: "After",
};
const SORTS: readonly AuditColumn[] = [
  "time",
  "person",
  "action",
  "type",
  "record",
];
export const isSort = (c: string): c is AuditSort =>
  (SORTS as readonly string[]).includes(c);

export const COLUMNS: Record<AuditColumn, LogColumn<AuditRow>> = {
  time: {
    id: "time",
    label: "Time",
    sorts: true,
    tabular: true,
    text: (r) => r.time,
  },
  person: { id: "person", label: "Person", sorts: true, text: (r) => r.person },
  role: { id: "role", label: "Role", text: (r) => r.role },
  action: { id: "action", label: "Action", sorts: true, text: (r) => r.action },
  type: { id: "type", label: "Type", sorts: true, text: (r) => r.type },
  record: { id: "record", label: "Record", sorts: true, text: (r) => r.record },
  field: { id: "field", label: "Field", text: (r) => r.field },
  // A value never kept is blank here; the entry says why.
  before: { id: "before", label: "Before", muted: true, text: (r) => r.before },
  after: { id: "after", label: "After", text: (r) => r.after },
};
export const ALWAYS: readonly AuditColumn[] = ["time", "action"];
export const ON_TABLETS: readonly AuditColumn[] = ["person", "record", "field"];
export const GROUPS: readonly { value: AuditGroup; label: string }[] = [
  { value: "none", label: "None" },
  { value: "day", label: "Day" },
  { value: "person", label: "Person" },
  { value: "record", label: "Record" },
];
