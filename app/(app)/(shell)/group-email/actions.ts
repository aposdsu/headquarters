"use server";

import { sendGroupEmail } from "@/server/actions/group-email";
import { getDb } from "@/server/db";
import { groupEmailPreview, type GroupAudience } from "@/server/group-email";
import { getRequestAccess, getRequestActor } from "@/server/request";

export async function send(input: unknown) {
  return sendGroupEmail(getDb(), await getRequestActor(), input);
}

/** Who the chosen audience covers now, for the form's count and the preview. */
export async function cover(audience: GroupAudience) {
  const access = await getRequestAccess();
  // Never a count of nobody, which would read as nobody to write to.
  if (!access) return { ok: false, error: "not-signed-in" } as const;
  const data = await groupEmailPreview(getDb(), access, audience);
  return { ok: true, data } as const;
}
