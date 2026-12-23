import { eq } from "drizzle-orm";
import { afterEach, expect, it } from "vitest";
import {
  confirmUpload,
  deleteFile,
  getDownloadLink,
  requestTaskUpload,
  requestUpload,
} from "@/server/actions/files.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import { admins, auditLog, members } from "@/server/db/schema.ts";
import { getStorageUsed } from "@/server/storage/check.ts";
import { resetStorage, setStorage } from "@/server/storage/client.ts";
import { sweepUnconfirmedUploads } from "@/server/storage/sweep.ts";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";
import { createTestDb } from "../support/db.ts";
import { deleteQueuedObjects, failSaves } from "../support/stored-objects.ts";

// The rules around stored files that the acceptance tests don't
// cover: who may delete or open a file, confirming only a finished upload,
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

it("lets any member upload, but only the uploader or an admin delete", async () => {
  const w = await world();
  const [plain, other, admin] = [
    await w.member(),
    await w.member(),
    await w.member(true),
  ];
  const fileId = await w.upload(plain);
  const del = (actor: { memberId: string }) =>
    deleteFile(w.db, actor, { fileId, reason: "Not needed" });
  expect(await del(other)).toEqual({ ok: false, error: "not-found" });
  expect(w.fake.keys()).toHaveLength(1);
  expect((await del(admin)).ok).toBe(true);
  await deleteQueuedObjects(w.db);
  expect(w.fake.keys()).toHaveLength(0);
});

it("keeps a file's object when its deletion couldn't be saved", async () => {
  const w = await world();
  const me = await w.member();
  const fileId = await w.upload(me);
  await failSaves(w.db);
  await expect(
    deleteFile(w.db, me, { fileId, reason: "Not needed" }),
  ).rejects.toThrow();
  await deleteQueuedObjects(w.db);
  expect(w.fake.keys()).toHaveLength(1);
  expect((await getDownloadLink(w.db, me, { fileId })).ok).toBe(true);
});

it("keeps every kind but the ones shown all over HQ to its uploader, and task uploads to admins too", async () => {
  const w = await world();
  const [owner, other, admin] = [
    await w.member(),
    await w.member(),
    await w.member(true),
  ];
  const asked = {
    contentType: "image/webp",
    size: 500,
    belongsToType: "task-submission",
    kind: "task-upload",
    belongsToId: `5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10:${owner.memberId}`,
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
    getDownloadLink(w.db, actor, { fileId });
  expect((await open(owner)).ok).toBe(true);
  expect((await open(admin)).ok).toBe(true);
  expect(await open(other)).toEqual({ ok: false, error: "not-found" });

  // A photo shows all over HQ. Any other kind is its uploader's: the page it's
  // on knows who may see it.
  const photo = await w.upload(owner, "profile-photo");
  expect((await getDownloadLink(w.db, other, { fileId: photo })).ok).toBe(true);
  const flyer = await w.upload(owner, "announcement-image");
  expect((await getDownloadLink(w.db, owner, { fileId: flyer })).ok).toBe(true);
  expect(await getDownloadLink(w.db, other, { fileId: flyer })).toEqual({
    ok: false,
    error: "not-found",
  });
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

  await deleteFile(w.db, me, { fileId: done, reason: "Replaced" });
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
