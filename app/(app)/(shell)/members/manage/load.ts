import { getDb } from "@/server/db";
import { loadOfficerTable } from "@/server/members/table";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestViewer } from "@/server/request";

/** The officer table for whoever is signed in, or null when they may not see it. */
export async function loadForRequest() {
  const [access, viewer] = await Promise.all([
    getRequestAccess(),
    getRequestViewer(),
  ]);
  const allowed =
    !!access &&
    (
      [
        "invite-and-import-members",
        "manage-the-roster",
        "remove-members",
        "delete-an-account",
        "change-a-members-status",
      ] as const
    ).some((p) => can(access, p));
  if (!access || !viewer || !allowed) return null;
  return {
    access,
    table: await loadOfficerTable(getDb(), access, viewer),
  };
}
