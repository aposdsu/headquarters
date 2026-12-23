import { afterEach, beforeEach, expect, it } from "vitest";
import { changeMemberEmail } from "@/server/actions/members.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  emailSends,
  featureSwitches,
  invitations,
  members,
} from "@/server/db/schema.ts";
import {
  INVITATION_MOVED_KIND,
  sendInvitationMovedEmail,
} from "@/server/email-change.ts";
import { sendInvitationEmail } from "@/server/email/invite.ts";
import type { sendEmails } from "@/server/email/send.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  INVITE_EMAIL_KIND,
  invitationExpiry,
  newInvitationToken,
  queueInvitationEmail,
  readInvitationLink,
} from "@/server/invitations.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

const NOW = new Date("2027-02-10T20:00:00Z");
const OLD = "pat@example.test";
const NEW = "pat.reed@example.test";

describeOnPostgres(
  "An invitation being sent while its address is corrected",
  () => {
    let t: Awaited<ReturnType<typeof createPostgresDb>>;
    const saved = { ...process.env };
    beforeEach(async () => {
      delete process.env.APP_SWITCHES;
      process.env.BETTER_AUTH_URL = "http://localhost:3000";
      clearSwitchCache();
      pinClock(NOW);
      t = await createPostgresDb();
      // Off for this officer, whose correction sends no invitation of its own.
      await t.db
        .insert(featureSwitches)
        .values({ name: "invitations", state: "off" });
    });
    afterEach(async () => {
      unpinClock();
      process.env = { ...saved };
      clearSwitchCache();
      await t.close();
    });

    it("stops the link being sent, sends another to the new address and tells the old one", async () => {
      const [officer, pat] = await t.db
        .insert(members)
        .values([
          { firstName: "Olive", lastName: "Lee" },
          { firstName: "Pat", lastName: "Reed", email: OLD },
        ])
        .returning();
      await t.db.insert(admins).values({ memberId: officer!.id });
      const { token, tokenHash } = newInvitationToken();
      const [invitation] = await t.db
        .insert(invitations)
        .values({
          memberId: pat!.id,
          tokenHash,
          sentAt: NOW,
          expiresAt: invitationExpiry(NOW),
        })
        .returning();
      await queueInvitationEmail(t.db, invitation!.id, token);

      const sent: { to: string; kind: string; text: string }[] = [];
      let finish = () => {};
      const finished = new Promise<void>((resolve) => (finish = resolve));
      const send: typeof sendEmails = async ({ emails, jobKey, db }) => {
        for (const { to, kind, text } of emails) {
          await finished;
          sent.push({ to: to.address, kind, text });
          await db.insert(emailSends).values({
            jobKey,
            address: to.address.toLowerCase(),
            kind,
            sentAt: NOW,
          });
        }
      };
      const deliver = () =>
        processOutbox(t.db, {
          [INVITE_EMAIL_KIND]: sendInvitationEmail(send),
          [INVITATION_MOVED_KIND]: sendInvitationMovedEmail(send),
        });

      // Delivery picks the email up just before the correction gets to it.
      const release = await t.hold({
        text: "select 1 from outbox for update",
      });
      const delivery = deliver();
      await t.heldUp(1);
      const correction = changeMemberEmail(
        t.db,
        { memberId: officer!.id },
        { memberId: pat!.id, email: NEW },
      );
      await t.heldUp(2);
      await release();
      expect(await correction).toMatchObject({ ok: true });
      finish();
      await delivery;
      await deliver();

      expect(await readInvitationLink(t.db, token)).toEqual({
        state: "expired",
      });
      const toNew = sent.filter(
        (s) => s.kind === INVITE_EMAIL_KIND && s.to === NEW,
      );
      expect(toNew).toHaveLength(1);
      const link = /\/invite\/([\w-]+)/.exec(toNew[0]!.text)![1]!;
      expect(await readInvitationLink(t.db, link)).toMatchObject({
        state: "open",
        email: NEW,
      });
      expect(
        sent.filter((s) => s.kind === INVITATION_MOVED_KIND).map((s) => s.to),
      ).toEqual([OLD]);
    });
  },
);
