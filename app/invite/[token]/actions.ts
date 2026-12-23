"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { acceptInvitation } from "@/server/actions/onboarding";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { createErrorClient } from "@/server/errors";
import { readInvitationLink } from "@/server/invitations";
import { SETUP_PATH } from "@/server/two-step-auth";
import { mustSetUpTwoStep } from "@/server/two-step";

const Input = z.object({ token: z.string().max(100), password: z.string() });

/**
 * Accepts the invitation as the member it was made for, then signs them in.
 * `next` is onboarding, or two-step setup first for someone who needs it: until
 * that's done their session opens nothing else.
 */
export async function accept(input: unknown) {
  const parsed = Input.safeParse(input);
  if (!parsed.success) return { ok: false, error: "not-found" } as const;
  const { token, password } = parsed.data;
  const db = getDb();
  // Holding the link is what says who they are.
  const link = await readInvitationLink(db, token);
  if (link.state !== "open") return { ok: false, error: "not-found" } as const;
  const result = await acceptInvitation(
    db,
    { memberId: link.memberId },
    { token, password },
  );
  if (!result.ok) return result;
  try {
    const { user } = await getAuth().api.signInEmail({
      body: { email: result.data.email, password },
      headers: await headers(),
    });
    if (await mustSetUpTwoStep(db, { id: user.id })) {
      return { ok: true, next: SETUP_PATH } as const;
    }
  } catch (error) {
    // The account is made and the link used, so there's nothing to try again:
    // /welcome sends someone who isn't signed in to the sign-in screen.
    createErrorClient(process.env).captureException(error);
  }
  return { ok: true, next: "/welcome" } as const;
}
