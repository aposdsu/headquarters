import { TYPE } from "@/components/ui/type";

/** The desktop attendance table's column headers, loading or loaded. */
export function AttendanceHead() {
  return (
    <thead className="bg-canvas-subtle text-left text-fg-muted">
      <tr className={TYPE.small}>
        <th className="px-4 py-2 font-semibold">Member</th>
        <th className="px-4 py-2 font-semibold">What happened</th>
        <th className="px-4 py-2 font-semibold">Credit</th>
        <th className="px-4 py-2 font-semibold">Decision</th>
        <th className="w-12 px-2 py-2">
          <span className="sr-only">More actions</span>
        </th>
      </tr>
    </thead>
  );
}
