"use server";

import { getDb } from "@/server/db";
import { setPasswordFromLink } from "@/server/system-admins";

/** Sets a new system admin's password from their link. */
export async function setPassword(token: string, password: string) {
  return setPasswordFromLink(getDb(), token, password);
}
