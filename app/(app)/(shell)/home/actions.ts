"use server";

import { getDb } from "@/server/db";
import { savePreference } from "@/server/actions/preferences";
import { getRequestActor } from "@/server/request";

// Customize home's Server Action: saves the member's own order and hidden
// blocks. The action holds every rule (the blocks that exist, at least one
// shown, the home-page switch).

export async function saveHomeBlocks(value: unknown) {
  return savePreference(getDb(), await getRequestActor(), {
    name: "home-blocks",
    value,
  });
}
