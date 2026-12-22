import { TYPE } from "@/components/ui/type";

/** Around the list: its width, not the window's, decides rows or table. */
export const ATTENDANCE_BOX =
  "@container relative overflow-hidden rounded-md border border-border-default bg-canvas";
// With a check-in photo and a long name the table needs about 840px, which a
// small desktop window with the sidebar open doesn't leave it.
export const ROWS_ONLY = "lg:@min-[880px]:hidden";
export const TABLE_ONLY = "hidden w-full lg:@min-[880px]:table";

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
