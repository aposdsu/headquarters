import { eq } from "drizzle-orm";
import { z } from "zod";
import { recordAudit } from "../audit-record.ts";
import type { Database } from "../db/index.ts";
import { members, notificationChoices } from "../db/schema.ts";
import { membersChanged } from "../messages/access.ts";
import {
  CHANNELS,
  SETTING_IDS,
  SETTING_KINDS,
  type Channel,
  type SettingKind,
} from "../notifications/kinds.ts";
import { readUnsubscribeToken } from "../notifications/unsubscribe.ts";
import { defineAction, type ActionResult } from "./define.ts";

// A member's push and email choice for each kind of notification. Nothing is
// locked on: every notification always shows in HQ.

async function save(
  tx: Database,
  memberId: string,
  kind: SettingKind,
  channel: Channel,
  enabled: boolean,
): Promise<void> {
  await tx
    .insert(notificationChoices)
    .values({ memberId, kind, channel, enabled })
    .onConflictDoUpdate({
      target: [
        notificationChoices.memberId,
        notificationChoices.kind,
        notificationChoices.channel,
      ],
      set: { enabled },
    });
}

const audit = (memberId: string, summary: string) => ({
  summary,
  recordType: "member",
  recordId: memberId,
  recordName: "Notification settings",
});

export const setNotificationChoice = defineAction({
  name: "notification-settings.choose",
  input: z
    .object({
      kind: z.enum(SETTING_IDS),
      channel: z.enum(CHANNELS),
      on: z.boolean(),
    })
    .refine(
      // A kind that only comes by email has no push choice to save.
      ({ kind, channel }) =>
        channel !== "push" ||
        !("emailOnly" in SETTING_KINDS.find((k) => k.id === kind)!),
    ),
  permission: "any-member",
  feature: "notifications",
  run: async ({ tx, actor, input }) => {
    await save(tx, actor.memberId, input.kind, input.channel, input.on);
    await membersChanged(tx, [actor.memberId]);
    return { memberId: actor.memberId };
  },
  audit: (_input, { memberId }) =>
    audit(memberId, "Changed a notification setting"),
});

// An unsubscribe link's two buttons. The signed link says who it's for, so
// they work signed out, and whatever the feature's switch says: turning
// emails off is always allowed.
async function fromLink(
  db: Database,
  input: unknown,
  enabled: boolean,
): Promise<ActionResult<{ kind: SettingKind }>> {
  const parsed = z
    .object({ token: z.string().min(1).max(400) })
    .safeParse(input);
  const link = parsed.success && readUnsubscribeToken(parsed.data.token);
  if (!link) return { ok: false, error: "not-found" };
  return db.transaction(async (tx) => {
    const [member] = await tx
      .select({ id: members.id })
      .from(members)
      .where(eq(members.id, link.memberId));
    if (!member) return { ok: false, error: "not-found" } as const;
    await save(tx, member.id, link.kind, "email", enabled);
    await recordAudit(
      tx,
      { memberId: member.id },
      {
        action: enabled
          ? "notification-settings.resubscribe"
          : "notification-settings.unsubscribe",
        ...audit(
          member.id,
          enabled
            ? "Turned emails back on from an email's link"
            : "Turned emails off from an email's link",
        ),
      },
    );
    return { ok: true, data: { kind: link.kind } } as const;
  });
}

export const unsubscribeEmails = (db: Database, input: unknown) =>
  fromLink(db, input, false);

export const resubscribeEmails = (db: Database, input: unknown) =>
  fromLink(db, input, true);
