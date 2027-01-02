import { redirect } from "next/navigation";
import { connection } from "next/server";
import { listApprovals } from "@/server/approvals";
import { listEventsToClose } from "@/server/closing";
import { getDb } from "@/server/db";
import { getRequestAccess } from "@/server/request";

// The old Closing queue address. Events to close are on Tasks now and what
// waits for approval is on Approvals, so the address goes to whichever holds
// something for this member: Tasks, unless they have nothing to close and
// something to approve.
export const instant = false;

export default async function ClosingQueuePage() {
  await connection();
  const access = await getRequestAccess();
  if (!access) return null;
  const db = getDb();
  const { toClose } = await listEventsToClose(db, access);
  if (toClose.length === 0) {
    const { kinds } = await listApprovals(db, access);
    if (kinds.length > 0) redirect("/approvals");
  }
  redirect("/tasks");
}
