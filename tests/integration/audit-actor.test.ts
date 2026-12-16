import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { recordAudit, type AuditActor } from "@/server/audit-record.ts";
import { HQ, SYSTEM_ADMIN } from "@/server/audit-kinds.ts";
import { listAuditLog } from "@/server/audit-log.ts";
import {
  admins,
  auditLog,
  featureSwitches,
  members,
} from "@/server/db/schema.ts";
import { recoverSystemAdmin } from "@/server/recovery.ts";
import { createTestDb } from "../support/db.ts";

// Who each audit entry says made the change, and how the person filter finds
// the entries of someone who isn't a member.

let saved: string | undefined;
beforeEach(() => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  while (open.length) await open.pop()!.close();
});

async function world() {
  const t = await createTestDb();
  open.push(t);
  await t.db
    .insert(featureSwitches)
    .values({ name: "audit-log", state: "everyone" });
  const [reader] = await t.db
    .insert(members)
    .values({ firstName: "Rae", lastName: "Reader", email: "rae@example.test" })
    .returning({ id: members.id });
  await t.db.insert(admins).values({ memberId: reader!.id });
  const record = (actor: AuditActor, name: string) =>
    recordAudit(t.db, actor, {
      action: "groups.rename",
      summary: "Renamed a group",
      recordType: "group",
      recordId: randomUUID(),
      recordName: name,
    });
  const names = async (personId?: string) => {
    const r = await listAuditLog(t.db, { memberId: reader!.id }, { personId });
    if (!r.ok) throw new Error(r.error);
    return r.data.entries.map((e) => e.recordName).sort();
  };
  return { db: t.db, client: t.client, reader: reader!.id, record, names };
}

it("finds each non-member by their own filter, never another's entries", async () => {
  const w = await world();
  await w.record({ memberId: w.reader }, "by a member");
  await w.record("system-admin", "by the system admin");
  await w.record("developer", "by a developer");
  await w.record("hq", "by HQ");

  expect(await w.names(SYSTEM_ADMIN)).toEqual(["by the system admin"]);
  expect(await w.names(HQ)).toEqual(["by HQ"]);
  expect(await w.names(w.reader)).toEqual(["by a member"]);
});

it("reads an entry older code wrote without a kind by whether it named a member", async () => {
  const w = await world();
  const legacy = (actorMemberId: string | null, recordName: string) =>
    w.db.insert(auditLog).values({
      actorMemberId,
      action: "groups.rename",
      summary: "Renamed a group",
      recordType: "group",
      recordId: randomUUID(),
      recordName,
    });
  await legacy(w.reader, "old, by a member");
  await legacy(null, "old, by no member");

  const r = await listAuditLog(w.db, { memberId: w.reader }, {});
  if (!r.ok) throw new Error(r.error);
  const kinds = Object.fromEntries(
    r.data.entries.map((e) => [e.recordName, e.actorKind]),
  );
  expect(kinds).toEqual({
    "old, by a member": "member",
    "old, by no member": "system-admin",
  });
  expect(await w.names(SYSTEM_ADMIN)).toEqual(["old, by no member"]);
});

it("refuses an entry whose kind and member disagree", async () => {
  const w = await world();
  const entry = {
    action: "groups.rename",
    summary: "Renamed a group",
    recordType: "group",
    recordId: randomUUID(),
    recordName: "mismatch",
  };
  await expect(
    w.db
      .insert(auditLog)
      .values({ ...entry, actorKind: "developer", actorMemberId: w.reader }),
  ).rejects.toThrow();
  await expect(
    w.db
      .insert(auditLog)
      .values({ ...entry, actorKind: "member", actorMemberId: null }),
  ).rejects.toThrow();
});

it("records the recovery command's changes as a developer's", async () => {
  const w = await world();
  await recoverSystemAdmin(w.db, { email: "admin@example.test" });
  await recoverSystemAdmin(w.db, { reset: true });
  const rows = await w.db
    .select({ action: auditLog.action, actorKind: auditLog.actorKind })
    .from(auditLog);
  expect(rows).toHaveLength(2);
  for (const row of rows) expect(row.actorKind).toBe("developer");
});

it("fills in who made each entry written before the actor kind was recorded", async () => {
  const w = await world();
  const old = (actorMemberId: string | null, action: string, summary: string) =>
    w.db.insert(auditLog).values({
      actorMemberId,
      action,
      summary,
      recordType: "test",
      recordId: randomUUID(),
      recordName: `${action}: ${summary}`,
    });
  await old(w.reader, "groups.rename", "Renamed a group");
  await old(null, "feature-switches.change", "A developer turned Blog off");
  await old(null, "feature-switches.change", "Turned Blog on for everyone");
  await old(null, "system-admin.create", "The recovery command created it");
  await old(null, "system-admin.reset", "The recovery command reset it");
  await old(null, "files.delete", "Deleted an upload that was never finished");
  await old(null, "admins.add", "Made an admin");

  // The fill-in statement from the migration that added the column.
  const migration = await readFile(
    path.join(
      import.meta.dirname,
      "../../drizzle/0031_audit_log_actor_kind.sql",
    ),
    "utf8",
  );
  const fill = migration
    .split("--> statement-breakpoint")
    .map((part) => part.trim())
    .find((part) => part.includes("UPDATE"))!;
  await w.client.exec(fill);

  const rows = await w.db
    .select({ name: auditLog.recordName, kind: auditLog.actorKind })
    .from(auditLog);
  expect(Object.fromEntries(rows.map((r) => [r.name, r.kind]))).toEqual({
    "groups.rename: Renamed a group": "member",
    "feature-switches.change: A developer turned Blog off": "developer",
    "feature-switches.change: Turned Blog on for everyone": "system-admin",
    "system-admin.create: The recovery command created it": "developer",
    "system-admin.reset: The recovery command reset it": "developer",
    "files.delete: Deleted an upload that was never finished": "hq",
    "admins.add: Made an admin": "system-admin",
  });
});
