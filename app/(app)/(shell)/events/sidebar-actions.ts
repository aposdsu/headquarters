"use server";

import { savePreference } from "@/server/actions/preferences";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The filters sidebar's state and both sidebars' widths, kept on the member's
// account.
export async function saveSidebars(value: {
  filtersHidden: boolean;
  filtersWidth: number;
  summaryWidth: number;
}) {
  return savePreference(getDb(), await getRequestActor(), {
    name: "events-sidebars",
    value,
  });
}
