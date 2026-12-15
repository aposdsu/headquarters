"use server";

import { headers } from "next/headers";
import { getAuth } from "@/server/auth";
import { getRequestActor } from "@/server/request";

/**
 * Sets a password for a member who has none (they connected Google first).
 * Better Auth refuses when they already have one; changing it goes through
 * its change-password endpoint, which asks for the current password.
 */
export async function setFirstPassword(newPassword: string) {
  if (!(await getRequestActor())) return { ok: false } as const;
  try {
    await getAuth().api.setPassword({
      headers: await headers(),
      body: { newPassword },
    });
    return { ok: true } as const;
  } catch {
    return { ok: false } as const;
  }
}
