"use server";

import type { ProgressFilters } from "@/lib/report-filters";
import { copyMemberContacts, downloadProgress } from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// Member progress's Server Actions: the actions hold every rule. The file and
// the copy get the search and filters on screen, so they hold what it shows.
export async function download(termId: string, filters: ProgressFilters) {
  return downloadProgress(getDb(), await getRequestActor(), {
    termId,
    filters,
  });
}

export async function copy(
  termId: string,
  field: "email" | "phone",
  filters: ProgressFilters,
) {
  return copyMemberContacts(getDb(), await getRequestActor(), {
    list: "member-progress",
    termId,
    field,
    filters,
  });
}
