"use server";

import { getDb } from "@/server/db";
import { setUpFromLink } from "@/server/system-admins";

/** Sets a new system admin's name and password from their link. */
export async function setUp(
  token: string,
  input: { firstName: string; lastName: string; password: string },
) {
  return setUpFromLink(getDb(), token, input);
}
