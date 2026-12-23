import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { pushSubscriptions } from "../db/schema.ts";
import { currentPushKey } from "../notifications/push-refusals.ts";
import { membersChanged } from "../messages/access.ts";
import { defineAction } from "./define.ts";

// Turning push on and off for the phone or computer a member is using. Its
// browser makes a subscription: an address at the browser maker's push
// service, and the keys that encrypt what's sent there.

// HQ sends requests to the address, so it takes only the push services
// browsers use, never any address a request names.
const PUSH_SERVICES = [
  /^fcm\.googleapis\.com$/, // Chrome and most Android browsers
  /\.push\.services\.mozilla\.com$/, // Firefox
  /\.push\.apple\.com$/, // Safari
  /\.notify\.windows\.com$/, // Edge
];

function isPushService(address: string): boolean {
  const url = URL.parse(address);
  return (
    url?.protocol === "https:" &&
    url.port === "" &&
    PUSH_SERVICES.some((host) => host.test(url.hostname))
  );
}

const key = z.string().regex(/^[\w-]+=*$/);

const audit = (memberId: string, summary: string) => ({
  summary,
  recordType: "member",
  recordId: memberId,
  recordName: "Notification settings",
});

export const subscribePush = defineAction({
  name: "push.subscribe",
  input: z.object({
    endpoint: z.string().max(2000).refine(isPushService),
    keys: z.object({ p256dh: key.max(200), auth: key.max(100) }),
    // The app's key its browser used, which a page open since before a change
    // of key still has.
    publicKey: key.max(200).optional(),
    // The address this browser had before, which it has let go of.
    replaces: z.string().max(2000).optional(),
  }),
  permission: "any-member",
  feature: "push-notifications",
  run: async ({ tx, actor, input }) => {
    const owner = {
      memberId: actor.memberId,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      publicKey: input.publicKey ?? currentPushKey(),
      refusedAt: null,
      refusedStatus: null,
    };
    if (input.replaces && input.replaces !== input.endpoint) {
      await tx
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.endpoint, input.replaces),
            eq(pushSubscriptions.memberId, actor.memberId),
          ),
        );
    }
    const [before] = await tx
      .select({ memberId: pushSubscriptions.memberId })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, input.endpoint));
    await tx
      .insert(pushSubscriptions)
      .values({ endpoint: input.endpoint, ...owner })
      // On a shared device, push goes to whoever turned it on last.
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: owner });
    await membersChanged(tx, [
      actor.memberId,
      ...(before && before.memberId !== actor.memberId
        ? [before.memberId]
        : []),
    ]);
    return { memberId: actor.memberId };
  },
  audit: (_input, { memberId }) =>
    audit(memberId, "Turned on push for a device"),
});

export const unsubscribePush = defineAction({
  name: "push.unsubscribe",
  input: z.object({ endpoint: z.string().max(2000) }),
  permission: "any-member",
  feature: "push-notifications",
  run: async ({ tx, actor, input }) => {
    const gone = await tx
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.endpoint, input.endpoint),
          eq(pushSubscriptions.memberId, actor.memberId),
        ),
      )
      .returning({ id: pushSubscriptions.id });
    if (gone.length > 0) await membersChanged(tx, [actor.memberId]);
    return { memberId: actor.memberId, changed: gone.length > 0 };
  },
  audit: (_input, { memberId, changed }) =>
    changed ? audit(memberId, "Turned off push for a device") : null,
});
