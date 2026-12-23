import { signToken } from "../../lib/messages/sign.ts";
import type { Actor } from "../actions/define.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { appUrl } from "../jobs/qstash.ts";
import { loadMemberNames } from "../members/name.ts";
import { whoMayUse } from "./access.ts";
import { messagesService } from "./service.ts";

/**
 * What a member's browser connects to the messages service with: where it is,
 * and a token that lasts 60 seconds. Null when they can't use Messages, or
 * this copy of HQ has no service.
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
  const name = (await loadMemberNames(db, [memberId])).get(memberId)!.name;
  return {
    address: service.address,
    token: await signToken(
      service.secrets,
      // HQ's own address from its settings, never the one a request names.
      { memberId, name, origin: new URL(appUrl("/")).origin },
      at,
    ),
  };
}
