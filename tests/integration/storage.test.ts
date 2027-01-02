import { eq } from "drizzle-orm";
import { afterEach, expect, it } from "vitest";
import {
  confirmUpload,
  getTaskFileLink,
  requestTaskUpload,
  requestUpload,
} from "@/server/actions/files.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  auditLog,
  chapterSettings,
  members,
  storedFiles,
} from "@/server/db/schema.ts";
import { FILES_USED } from "@/server/messages/space.ts";
import { getStorageUsed } from "@/server/storage/check.ts";
import { resetStorage, setStorage } from "@/server/storage/client.ts";
import { removeStoredFileAfterCommit } from "@/server/storage/files.ts";
import { sweepUnconfirmedUploads } from "@/server/storage/sweep.ts";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";
import { createTestDb } from "../support/db.ts";
import { deleteQueuedObjects } from "../support/stored-objects.ts";

// The rules around stored files that the acceptance tests don't
// cover: who may open a file, confirming only a finished upload,
// and the storage count for the System page.

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  unpinClock();
  resetStorage();
  while (closers.length) await closers.pop()!();
});

async function world() {
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const fake = createFakeR2({ now });
  setStorage(fake.storage);
  const { db, close } = await createTestDb();
  closers.push(close);
  let n = 0;
  const member = async (admin = false) => {
    const [m] = await db
      .insert(members)
      .values({ firstName: "M", lastName: `${++n}`, email: `m${n}@x.test` })
      .returning();
    if (admin) await db.insert(admins).values({ memberId: m.id });
    return { memberId: m.id };
  };
  const upload = async (
    actor: { memberId: string },
    kind = "event-file",
    size = 500,
    finish = true,
  ) => {
    const r = await requestUpload(db, actor, {
      kind,
      contentType: "image/webp",
      size,
      belongsToType: "event",
      belongsToId: "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10",
    });
    if (!r.ok) throw new Error(r.error);
    if (finish) {
      await fake.storage.fetch(r.data.url, {
        method: "PUT",
        headers: { "Content-Type": "image/webp" },
        body: new Uint8Array(size),
      });
    }
    return r.data.fileId;
  };
  return { db, fake, member, upload };
}

it("keeps a file's object when its deletion couldn't be saved", async () => {
  const w = await world();
  const me = await w.member();
  const fileId = await w.upload(me);
  const [file] = await w.db
    .select()
    .from(storedFiles)
    .where(eq(storedFiles.id, fileId));
  // What every action that deletes one calls, in a change that then fails.
  await expect(
    w.db.transaction(async (tx) => {
      await removeStoredFileAfterCommit(tx, file!, me.memberId, "Not needed");
      throw new Error("The save failed.");
    }),
  ).rejects.toThrow("The save failed.");
  await deleteQueuedObjects(w.db);
  expect(w.fake.keys()).toHaveLength(1);
  const [after] = await w.db
    .select()
    .from(storedFiles)
    .where(eq(storedFiles.id, fileId));
  expect(after).toEqual(file);
});

it("keeps task uploads to the uploader and whoever approves form answers", async () => {
  const w = await world();
  const [owner, other, admin] = [
    await w.member(),
    await w.member(),
    await w.member(true),
  ];
  const taskId = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10";
  const asked = {
    contentType: "image/webp",
    size: 500,
    belongsToType: "task-submission",
    kind: "task-upload",
    belongsToId: `${taskId}:${owner.memberId}`,
  };
  // Only the action that checks the task can start one.
  expect(await requestUpload(w.db, owner, asked)).toMatchObject({
    ok: false,
    error: "invalid-input",
  });
  const odd = { ...asked, belongsToId: "-".repeat(36) };
  expect(await requestTaskUpload(w.db, owner, odd)).toMatchObject({
    ok: false,
    error: "invalid-input",
  });
  const link = await requestTaskUpload(w.db, owner, asked);
  if (!link.ok) throw new Error(link.error);
  const { fileId } = link.data;
  const open = (actor: { memberId: string }) =>
    getTaskFileLink(w.db, actor, taskId, fileId);
  expect((await open(owner)).ok).toBe(true);
  expect((await open(admin)).ok).toBe(true);
  expect(await open(other)).toEqual({ ok: false, error: "not-found" });
});

it("confirms only a finished upload, by its uploader, and counts confirmed bytes", async () => {
  const w = await world();
  const [me, other] = [await w.member(), await w.member()];
  const unfinished = await w.upload(me, "event-file", 300, false);
  expect(await confirmUpload(w.db, me, { fileId: unfinished })).toEqual({
    ok: false,
    error: "not-found",
  });

  const done = await w.upload(me, "event-file", 700);
  expect(await confirmUpload(w.db, other, { fileId: done })).toEqual({
    ok: false,
    error: "not-found",
  });
  expect((await confirmUpload(w.db, me, { fileId: done })).ok).toBe(true);
  expect(await getStorageUsed(w.db)).toBe(700);

  await w.db
    .update(storedFiles)
    .set({ deletedAt: now(), deleteReason: "Replaced" })
    .where(eq(storedFiles.id, done));
  expect(await getStorageUsed(w.db)).toBe(0);
});

it("records an unfinished upload the sweep deletes as HQ's change", async () => {
  const w = await world();
  const me = await w.member();
  await w.upload(me, "event-file", 500, false);
  pinClock(new Date("2027-02-12T20:00:00Z"));

  expect(await sweepUnconfirmedUploads(w.db)).toEqual({ deleted: 1 });
  const [entry] = await w.db
    .select({
      action: auditLog.action,
      actorKind: auditLog.actorKind,
      actorMemberId: auditLog.actorMemberId,
    })
    .from(auditLog)
    .where(eq(auditLog.action, "files.delete"));
  expect(entry).toEqual({
    action: "files.delete",
    actorKind: "hq",
    actorMemberId: null,
  });
});

it("adds what the messages service says its files took to the storage used", async () => {
  const w = await world();
  const me = await w.member();
  const file = await w.upload(me, "event-file", 700);
  expect((await confirmUpload(w.db, me, { fileId: file })).ok).toBe(true);
  expect(await getStorageUsed(w.db)).toBe(700);

  await w.db
    .insert(chapterSettings)
    .values({ name: FILES_USED, value: "2500" });
  expect(await getStorageUsed(w.db)).toBe(3200);

  await w.db
    .update(chapterSettings)
    .set({ value: "0" })
    .where(eq(chapterSettings.name, FILES_USED));
  expect(await getStorageUsed(w.db)).toBe(700);
});
