import Link from "next/link";
import { connection } from "next/server";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { confirmedUntil } from "@/server/system-admin-account";
import { listSystemAdmins, type SystemAdminRow } from "@/server/system-admins";
import { requestVisit, requireSystemPage } from "@/server/system-page-access";
import { Page } from "../../_shell/page-frame";
import { PeopleLine } from "../people";
import { AddSystemAdmin } from "./add-system-admin";
import { SystemAdmins, type SystemAdminItem } from "./system-admins";

// Who the system admins are, and adding, resetting and removing them. Only a
// system admin opens it: for everyone else it doesn't exist.
export const instant = false;

/** The small lines under a system admin's name: since when, and who added them. */
function linesFor(
  a: SystemAdminRow,
  timeZone: string,
  at: Date,
): SystemAdminItem["lines"] {
  const day = (d: Date, format: string) =>
    formatChapterTime(d, timeZone, format);
  if (!a.setUp) {
    const added = `Added ${day(a.addedAt, "MMM d")}${a.addedBy ? ` by ${a.addedBy}` : ""}`;
    if (!a.linkUntil) return [added];
    return [
      a.linkUntil > at
        ? `${added} · Their setup link works until ${day(a.linkUntil, "MMM d")}`
        : // Placeholder copy, not yet worded by the designer.
          `${added} · Their setup link ran out on ${day(a.linkUntil, "MMM d")}`,
    ];
  }
  const since = `System admin since ${day(a.addedAt, "MMM d, yyyy")}`;
  const who = a.addedBy
    ? ` · Added by ${a.addedBy}`
    : a.first
      ? " · The first system admin"
      : "";
  // Until they give a name, the email is their name above.
  return a.name === a.email ? [since + who] : [a.email, since + who];
}

export default async function SystemAdminsPage() {
  await requireSystemPage();
  // Read at request time: who's a system admin changes.
  await connection();
  const db = getDb();
  const [admins, visit, { timeZone }] = await Promise.all([
    listSystemAdmins(db),
    requestVisit(),
    getChapterSettings(db),
  ]);
  const confirmed =
    visit.id && visit.sessionId
      ? await confirmedUntil(db, { id: visit.id, sessionId: visit.sessionId })
      : null;
  const at = now();
  return (
    <Page
      title="System admins"
      width="list"
      sub={
        <PeopleLine>
          System admins look after the app itself: its limits, features and
          settings. They sign in separately and aren&apos;t members of the
          chapter. People who run the chapter are on{" "}
          <Link href="/system/admins" className="text-link underline">
            Admins
          </Link>
          . Keep at least two, so one can let the other back in.
        </PeopleLine>
      }
      actions={
        <AddSystemAdmin confirmedUntil={confirmed?.toISOString() ?? null} />
      }
    >
      <SystemAdmins
        admins={admins.map((a) => ({
          id: a.id,
          name: a.name,
          initials: a.initials,
          email: a.email,
          setUp: a.setUp,
          lines: linesFor(a, timeZone, at),
        }))}
        you={visit.id ?? ""}
        confirmedUntil={confirmed?.toISOString() ?? null}
      />
    </Page>
  );
}
