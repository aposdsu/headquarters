import { getDb } from "@/server/db";
import { canOpenOfficerTable, loadOfficerTable } from "@/server/members/table";
import { getRequestAccess, getRequestViewer } from "@/server/request";

/** The officer table for whoever is signed in, or null when they may not see it. */
export async function loadForRequest() {
  const [access, viewer] = await Promise.all([
    getRequestAccess(),
    getRequestViewer(),
  ]);
  if (!access || !viewer || !canOpenOfficerTable(access)) return null;
  return {
    access,
    table: await loadOfficerTable(getDb(), access, viewer),
  };
}
