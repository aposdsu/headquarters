"use server";

import { copyMemberContacts } from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// Members behind's Server Action: everyone behind, not only the rows on screen.
export async function copyBehind(termId: string, field: "email" | "phone") {
  return copyMemberContacts(getDb(), await getRequestActor(), {
    list: "whos-behind",
    termId,
    field,
  });
}
