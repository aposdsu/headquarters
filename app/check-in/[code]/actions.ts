"use server";

import { scanCheckIn } from "@/server/actions/check-in";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

/** Checks the member in with the pass their scan gave them and where they are. */
export async function checkInHere(input: unknown) {
  return scanCheckIn(getDb(), await getRequestActor(), input);
}
