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
  if (!access) return { count: 0, bounced: [], sample: [] };
  return groupEmailPreview(getDb(), access, audience);
}
