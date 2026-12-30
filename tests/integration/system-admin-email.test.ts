import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { auditLog, outbox, systemAdmins } from "@/server/db/schema.ts";
import {
  openNewEmail,
  pendingEmailOf,
  requestOwnEmailChange,
} from "@/server/system-admin-email.ts";
import { addSystemAdmin } from "@/server/system-admins.ts";
import { createTestDb } from "../support/db.ts";

// A system admin changing their own email, and the emails to the other system
// admins when one is added.

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  const at = new Date();
  for (const [id, first] of [
    ["me", "Morgan"],
    ["sam", "Sam"],
  ] as const) {
    await t.db.insert(systemAdmins).values({
      id,
      name: `${id}@example.test`,
      email: `${id}@example.test`,
      firstName: first,
      lastName: "Ellis",
      twoFactorEnabled: true,
      createdAt: at,
      updatedAt: at,
    });
  }
});
afterEach(() => t.close());

const queued = async () =>
  (await t.db.select().from(outbox)).map((row) => ({
    kind: row.kind,
    payload: row.payload as Record<string, unknown>,
  }));

it("refuses an empty address, its own and another system admin's, and sends nothing", async () => {
  for (const [email, message] of [
    ["", "Enter an email address, like name@example.com."],
    ["ME@example.test", "That's already your email."],
    ["sam@example.test", "Another system admin uses that email."],
  ] as const) {
    const answer = await requestOwnEmailChange(t.db, "me", { email });
    expect(answer).toEqual({
      ok: false,
      error: "invalid-input",
      fieldErrors: { email: [message] },
    });
  }
  expect(await queued()).toEqual([]);
  expect(await pendingEmailOf(t.db, "me")).toBeNull();
});

it("sends a link to the new address and a notice to the old, and changes the email only once the link is opened", async () => {
  const answer = await requestOwnEmailChange(t.db, "me", {
    email: " New@Example.test ",
  });
  expect(answer).toMatchObject({
    ok: true,
    data: { email: "new@example.test" },
  });
  const sent = await queued();
  const link = sent.find((row) => row.kind === "system-admin-link-email");
  const notice = sent.find((row) => row.kind === "system-admin-sign-in-email");
  expect(link?.payload).toMatchObject({
    to: "new@example.test",
    what: "email",
  });
  expect(notice?.payload).toMatchObject({
    to: "me@example.test",
    news: "email-change",
    about: "new@example.test",
  });
  const [row] = await t.db
    .select()
    .from(systemAdmins)
    .where(eq(systemAdmins.id, "me"));
  expect(row?.email).toBe("me@example.test");
  expect(await pendingEmailOf(t.db, "me")).toBe("new@example.test");

  const token = new URL(String(link?.payload.url)).pathname.split("/").pop()!;
  expect(await openNewEmail(t.db, token)).toEqual({
    ok: true,
    email: "new@example.test",
  });
  const [moved] = await t.db
    .select()
    .from(systemAdmins)
    .where(eq(systemAdmins.id, "me"));
  expect(moved?.email).toBe("new@example.test");
  expect(await pendingEmailOf(t.db, "me")).toBeNull();
  // Once only.
  expect(await openNewEmail(t.db, token)).toEqual({ ok: false });
  const actions = (await t.db.select().from(auditLog)).map((r) => r.action);
  expect(actions).toContain("system-admins.change-email");
});

it("a link that isn't one of ours changes nothing", async () => {
  const answer = await requestOwnEmailChange(t.db, "me", {
    email: "new@example.test",
  });
  expect(answer).toMatchObject({ ok: true });
  const unchanged = async () => {
    const [row] = await t.db
      .select({ email: systemAdmins.email })
      .from(systemAdmins)
      .where(eq(systemAdmins.id, "me"));
    expect(row?.email).toBe("me@example.test");
    expect(await pendingEmailOf(t.db, "me")).toBe("new@example.test");
  };
  // Right shape, wrong link.
  expect(await openNewEmail(t.db, "x".repeat(43))).toEqual({ ok: false });
  await unchanged();

  // Wrong shape, yet the link kept for them: a link is only ever made in the
  // right shape, so one that isn't is never taken, whatever is kept.
  const short = "short";
  await t.db
    .update(systemAdmins)
    .set({ pendingEmailHash: createHash("sha256").update(short).digest("hex") })
    .where(eq(systemAdmins.id, "me"));
  expect(await openNewEmail(t.db, short)).toEqual({ ok: false });
  await unchanged();
});

it("tells every other system admin, never the one who added or the one added, and carries no setup link", async () => {
  await addSystemAdmin(t.db, "me", { email: "jamie@example.test" });
  const mail = (await queued()).filter(
    (row) => row.kind === "system-admin-sign-in-email",
  );
  expect(mail.map((m) => m.payload.to)).toEqual(["sam@example.test"]);
  expect(mail[0]?.payload).toMatchObject({
    news: "added-other",
    about: "jamie@example.test",
    by: "Morgan Ellis",
  });
  expect(JSON.stringify(mail)).not.toContain("/system/set-up/");
});
