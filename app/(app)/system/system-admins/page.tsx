import { connection } from "next/server";
import { getDb } from "@/server/db";
import { confirmedUntil } from "@/server/system-admin-account";
import { listSystemAdmins } from "@/server/system-admins";
import { requestVisit, requireSystemPage } from "@/server/system-page-access";
import { Page } from "../../_shell/page-frame";
import { SystemAdmins } from "./system-admins";

// Who the system admins are, and adding, resetting and removing them. Only a
// system admin opens it: for everyone else it doesn't exist.
export const instant = false;

export default async function SystemAdminsPage() {
  await requireSystemPage("/system/system-admins");
  // Read at request time: who's a system admin changes.
  await connection();
  const db = getDb();
  const [admins, visit] = await Promise.all([
    listSystemAdmins(db),
    requestVisit(),
  ]);
  const confirmed =
    visit.id && visit.sessionId
      ? await confirmedUntil(db, { id: visit.id, sessionId: visit.sessionId })
      : null;
  // Placeholder title, like the page's other words.
  return (
    <Page title="System admins" width="list">
      <SystemAdmins
        admins={admins}
        you={visit.id ?? ""}
        confirmedUntil={confirmed?.toISOString() ?? null}
      />
    </Page>
  );
}
