import { signToken } from "../../lib/messages/sign.ts";
import type { Actor } from "../actions/define.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { whoMayUse } from "./access.ts";
import { signInOrigin } from "./origin.ts";
import { sendMember, sendSettings } from "./jobs.ts";
import { TRY_MS } from "./queue.ts";
import { MessagesPaused, messagesService } from "./service.ts";
import { loadMemberState } from "./state.ts";

/**
 * What a member's browser connects to the messages service with: where it is,
 * and a token that lasts 60 seconds. Null when they can't use Messages, or
 * this copy of HQ has no service. Throws when the service can't be reached.
 */
export async function messagesToken(
  db: Database,
  actor: Actor,
): Promise<{ address: string; token: string } | null> {
  const service = messagesService();
  if (!service) return null;
  // Before anything is read: whatever ends their access after this is later
  // than the token, so the service refuses it.
  const at = now().getTime();
  const { memberId } = actor;
  // Read from the database, not this server's copy of the switches, which can
  // be a minute old: a token given after it's off would outlive the switch.
  if (!(await whoMayUse(db, { memberIds: [memberId] })).has(memberId)) {
    return null;
  }
  // The service lets in only someone whose state it has. Sending it each time
  // means nothing that was missed keeps them out, and their name and devices
  // are the newest.
  const state = await sendMember(db, memberId, { timeoutMs: TRY_MS }).catch(
    (error: unknown) => {
      if (!(error instanceof MessagesPaused)) throw error;
      // It lets nobody in, and only it can tell their browser until when.
      return loadMemberState(db, memberId, 0);
    },
  );
  if (!state?.mayUse) return null;
  // Every preview shares one service, so it's told where to call back each time
  // someone connects to this one. The live site says it when its settings change.
  // A failure here only means no push; the member still gets in.
  if (process.env.VERCEL_ENV === "preview") {
    await sendSettings(db, { timeoutMs: TRY_MS }).catch(() => undefined);
  }
  return {
    address: service.address,
    token: await signToken(
      service.secrets,
      // HQ's own address from its settings, never the one a request names.
      { memberId, name: state.name, origin: signInOrigin() },
      at,
    ),
  };
}
