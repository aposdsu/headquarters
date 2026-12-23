// Acceptance tests for uploads made small on the phone, stored in
// R2 (server side). There is no product screen, so these are Vitest
// integration tests (PGlite) against a fake R2 that checks AWS signatures the
// way R2 does (support/fake-r2.ts). The in-browser behaviour (shrinking, the
// Safari fallback, keeping the original, refusing a big PDF or a video) are in
// uploads.spec.ts (Playwright).
//
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
//
// ---------------------------------------------------------------------------
// The surface these tests expect the engineer to build
// ---------------------------------------------------------------------------
// server/storage/client.ts
//   setStorage(storage: Storage | null): void   // tests hand HQ the fake R2
//   resetStorage(): void                        // back to reading env
//   `Storage` is { endpoint, bucket, accessKeyId, secretAccessKey, region,
//   fetch } (see support/fake-r2.ts). Every request to R2 goes through
//   storage.fetch, signed with aws4fetch (use `allHeaders: true`, or it leaves
//   content-type and content-length out of the signature).
// server/db/schema.ts
//   storedFiles table (SQL name stored_files), properties: id, key, bucket,
//   kind, size, contentType, uploadedBy (member id), createdAt, confirmedAt,
//   belongsToType, belongsToId, deletedAt, deletedBy (member id, null for a
//   timed rule), deleteReason.
// server/actions/files.ts (all made with defineAction, so the result shape is
// the usual { ok, data } / { ok: false, error }):
//   requestUpload(db, actor, { kind, contentType, size, belongsToType,
//     belongsToId })
//       -> data { fileId, url }  url: presigned PUT on the bucket, for exactly
//          this size and content type, valid for a short time
//   confirmUpload(db, actor, { fileId }) -> data { fileId }
//   getDownloadLink(db, actor, { fileId }) -> data { url }  one-hour GET link
//   deleteFile(db, actor, { fileId, reason }) -> data { fileId }
// server/storage/sweep.ts
//   sweepUnconfirmedUploads(db): Promise<{ deleted: number }>
//       the daily sweep: uploads never confirmed after a day are deleted
// server/storage/check.ts
//   runDailyStorageCheck(db): Promise<{ unrecorded: string[] }>
//       lists the bucket, compares with stored_files, saves the keys with no
//       record for the System page, deletes nothing
//   getUnrecordedFiles(db): Promise<string[]>   what the System page reads
//
// Dates: "today" is pinned to 2027-02-10 (20:00 UTC); the fake R2 uses the
// same pinned clock.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { deleteQueuedObjects } from "../support/stored-objects.ts";
import { createFakeR2 } from "./support/fake-r2.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  close: () => Promise<void>;
};

const open: Opened[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/storage/client.ts")).resetStorage();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");
const HOUR = 3600_000;
const MB = 1024 * 1024;

async function world(fakeOptions: { pageSize?: number } = {}) {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const fake = createFakeR2({ now: () => clock.now(), ...fakeOptions });
  (await load("@root/server/storage/client.ts")).setStorage(fake.storage);

  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };
  const admin = async () => {
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: "Admin",
      email: "admin@example.test",
    });
    await insert(s.admins, { memberId: m.id });
    return m;
  };
  const files = async () =>
    (await db.select().from(s.storedFiles)) as {
      [key: string]: unknown;
    }[];
  const audit = async () =>
    (await db.select().from(s.auditLog)) as { [key: string]: unknown }[];

  const actions = await load("@root/server/actions/files.ts");
  const announcementId = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10";

  /** Asks for an upload link and returns the whole result. */
  const request = (
    actor: { memberId: string } | null,
    over: Record<string, unknown> = {},
  ) =>
    actions.requestUpload(db, actor, {
      kind: "announcement-image",
      contentType: "image/webp",
      size: 1000,
      belongsToType: "announcement",
      belongsToId: announcementId,
      ...over,
    });
  /** What the browser does: PUT the bytes to the signed link. */
  const put = (
    url: string,
    bytes: number,
    contentType = "image/webp",
  ): Promise<Response> =>
    fake.storage.fetch(url, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: new Uint8Array(bytes).fill(7),
    });
  /** A full, honest upload: link, PUT, confirm. Returns the file's id and key. */
  const uploadAndConfirm = async (
    actor: { memberId: string },
    over: Record<string, unknown> = {},
  ) => {
    const r = await request(actor, over);
    expect(r.ok).toBe(true);
    const size = (over.size as number | undefined) ?? 1000;
    const res = await put(
      r.data.url,
      size,
      (over.contentType as string | undefined) ?? "image/webp",
    );
    expect(res.status).toBe(200);
    expect(
      (
        await actions.confirmUpload(
          db,
          actor ? { memberId: actor.memberId } : null,
          {
            fileId: r.data.fileId,
          },
        )
      ).ok,
    ).toBe(true);
    const row = (await files()).find((f) => f.id === r.data.fileId)!;
    return { fileId: r.data.fileId as string, key: row.key as string };
  };

  return {
    ...t,
    s,
    fake,
    clock,
    actions,
    admin,
    files,
    audit,
    request,
    put,
    uploadAndConfirm,
    announcementId,
  };
}

describe("Storage refuses a different file", () => {
  it("Confirm storage refuses a file of a different size or type, and any image over 2 MB", async () => {
    const w = await world();
    const me = await w.admin();
    const { data } = await w.request({ memberId: me.id }, { size: 1000 });

    // A different size, with the right type.
    expect((await w.put(data.url, 1001)).status).toBe(403);
    expect((await w.put(data.url, 999)).status).toBe(403);
    // The right size, with a different type.
    expect((await w.put(data.url, 1000, "image/png")).status).toBe(403);
    expect((await w.put(data.url, 1000, "application/pdf")).status).toBe(403);
    // A big original sent to a link made for a small file.
    expect((await w.put(data.url, 3 * MB)).status).toBe(403);
    expect(w.fake.keys()).toEqual([]);

    // The file the link was made for goes through.
    expect((await w.put(data.url, 1000)).status).toBe(200);
    expect(w.fake.keys()).toHaveLength(1);

    // The link is private: the same address without its signature is refused.
    const bare = new URL(data.url);
    bare.search = "";
    const res = await w.fake.storage.fetch(bare.toString(), { method: "GET" });
    expect(res.status).toBe(403);

    // HQ won't make a link for an image over 2 MB in the first place.
    for (const contentType of ["image/webp", "image/jpeg", "image/png"]) {
      const big = await w.request(
        { memberId: me.id },
        { contentType, size: 3 * MB },
      );
      expect(big).toMatchObject({ ok: false, error: "invalid-input" });
    }
    // 1 MB images are fine.
    expect((await w.request({ memberId: me.id }, { size: 1 * MB })).ok).toBe(
      true,
    );
  });
});

describe("Files HQ refuses to take", () => {
  it("Confirm HQ refuses to sign a link for a PDF over 10 MB or a video", async () => {
    const w = await world();
    const me = await w.admin();
    const actor = { memberId: me.id };
    const pdf = (size: number) =>
      w.request(actor, {
        kind: "event-file",
        contentType: "application/pdf",
        size,
      });

    expect(await pdf(11 * MB)).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    for (const contentType of ["video/mp4", "video/quicktime", "video/webm"]) {
      expect(
        await w.request(actor, {
          kind: "event-file",
          contentType,
          size: 5 * MB,
        }),
      ).toMatchObject({ ok: false, error: "invalid-input" });
    }
    // Nothing was recorded for the refusals.
    expect(await w.files()).toHaveLength(0);

    // A PDF at 5 MB is fine.
    expect((await pdf(5 * MB)).ok).toBe(true);
  });
});

describe("Fields that take only an image", () => {
  const WRONG_KIND = "HQ can't use this kind of file. Choose a PNG or JPG.";

  it.each([
    "announcement-image",
    "description-image",
    "blog-image",
    "check-in-photo",
    "profile-photo",
    "store-photo",
    "logo",
    "file-thumbnail",
  ])(
    "Confirm HQ refuses to sign a link for a PDF as %s, and records nothing",
    async (kind) => {
      const w = await world();
      const me = await w.admin();

      const r = await w.request(
        { memberId: me.id },
        { kind, contentType: "application/pdf" },
      );

      expect(r).toEqual({
        ok: false,
        error: "invalid-input",
        fieldErrors: { size: [WRONG_KIND] },
      });
      expect(await w.files()).toEqual([]);
    },
  );

  it("Confirm event files and task uploads still take a PDF", async () => {
    const w = await world();
    const me = await w.admin();
    const actor = { memberId: me.id };
    const pdf = { contentType: "application/pdf" };

    const eventFile = await w.request(actor, {
      ...pdf,
      kind: "event-file",
      belongsToType: "event",
    });
    const taskUpload = await w.actions.requestTaskUpload(w.db, actor, {
      ...pdf,
      kind: "task-upload",
      size: 1000,
      belongsToType: "task-submission",
      belongsToId: `${w.announcementId}:${me.id}`,
    });

    expect(eventFile.ok).toBe(true);
    expect(taskUpload.ok).toBe(true);
    expect(await w.files()).toHaveLength(2);
  });
});

describe("One-hour download link", () => {
  it("Confirm a stored private file opens through a link that stops working after an hour", async () => {
    const w = await world();
    const me = await w.admin();
    const actor = { memberId: me.id };
    const { fileId, key } = await w.uploadAndConfirm(actor);

    const link = await w.actions.getDownloadLink(w.db, actor, { fileId });
    expect(link.ok).toBe(true);

    const first = await w.fake.storage.fetch(link.data.url);
    expect(first.status).toBe(200);
    expect((await first.arrayBuffer()).byteLength).toBe(1000);

    // 59 minutes later it still works; 61 minutes later it doesn't.
    w.clock.pinClock(new Date(PINNED.getTime() + 59 * 60_000));
    expect((await w.fake.storage.fetch(link.data.url)).status).toBe(200);
    w.clock.pinClock(new Date(PINNED.getTime() + 61 * 60_000));
    expect((await w.fake.storage.fetch(link.data.url)).status).toBe(403);

    // The object itself is still there; a new link opens it again.
    expect(w.fake.has(key)).toBe(true);
    const again = await w.actions.getDownloadLink(w.db, actor, { fileId });
    expect((await w.fake.storage.fetch(again.data.url)).status).toBe(200);
  });
});

describe("Signed in only", () => {
  it("Confirm HQ refuses to make an upload link when nobody is signed in", async () => {
    const w = await world();
    const me = await w.admin();
    const { fileId } = await w.uploadAndConfirm({ memberId: me.id });
    const before = (await w.files()).length;

    expect(await w.request(null)).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.actions.getDownloadLink(w.db, null, { fileId })).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.actions.confirmUpload(w.db, null, { fileId })).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect((await w.files()).length).toBe(before);
  });
});

describe("Every upload has a record", () => {
  it("Confirm making an upload link writes a stored_files record, and confirming it marks it confirmed", async () => {
    const w = await world();
    const me = await w.admin();
    const actor = { memberId: me.id };

    const r = await w.request(actor, {
      kind: "announcement-image",
      contentType: "image/webp",
      size: 4321,
    });
    expect(r.ok).toBe(true);

    // The link points at our bucket.
    const url = new URL(r.data.url);
    expect(url.origin).toBe(w.fake.storage.endpoint);
    expect(url.pathname.startsWith(`/${w.fake.storage.bucket}/`)).toBe(true);

    const [row] = await w.files();
    expect(await w.files()).toHaveLength(1);
    expect(row).toMatchObject({
      id: r.data.fileId,
      bucket: w.fake.storage.bucket,
      kind: "announcement-image",
      size: 4321,
      contentType: "image/webp",
      uploadedBy: me.id,
      belongsToType: "announcement",
      belongsToId: w.announcementId,
      confirmedAt: null,
      deletedAt: null,
    });
    expect(typeof row.key).toBe("string");
    expect(url.pathname).toBe(`/${w.fake.storage.bucket}/${row.key as string}`);
    expect(new Date(row.createdAt as Date).getTime()).toBe(PINNED.getTime());

    // Each link gets its own key.
    const r2 = await w.request(actor);
    const keys = (await w.files()).map((f) => f.key);
    expect(new Set(keys).size).toBe(2);
    expect(r2.ok).toBe(true);

    // The browser uploads, then reports it done.
    expect((await w.put(r.data.url, 4321)).status).toBe(200);
    w.clock.pinClock(new Date(PINNED.getTime() + 5_000));
    expect(
      await w.actions.confirmUpload(w.db, actor, { fileId: r.data.fileId }),
    ).toMatchObject({ ok: true });
    const confirmed = (await w.files()).find((f) => f.id === r.data.fileId)!;
    expect(new Date(confirmed.confirmedAt as Date).getTime()).toBe(
      PINNED.getTime() + 5_000,
    );
  });

  it("Confirm an upload never confirmed is deleted after a day", async () => {
    const w = await world();
    const me = await w.admin();
    const actor = { memberId: me.id };
    const { sweepUnconfirmedUploads } = await load(
      "@root/server/storage/sweep.ts",
    );

    // One upload finished and confirmed; one finished in R2 but never
    // confirmed; one link made and never used.
    const kept = await w.uploadAndConfirm(actor);
    const half = await w.request(actor);
    await w.put(half.data.url, 1000);
    const unused = await w.request(actor);
    const halfKey = (await w.files()).find((f) => f.id === half.data.fileId)!
      .key as string;

    // 23 hours later: nothing is old enough.
    w.clock.pinClock(new Date(PINNED.getTime() + 23 * HOUR));
    expect(await sweepUnconfirmedUploads(w.db)).toEqual({ deleted: 0 });
    expect(w.fake.has(halfKey)).toBe(true);

    // 25 hours later: both unconfirmed ones go, the confirmed one stays.
    w.clock.pinClock(new Date(PINNED.getTime() + 25 * HOUR));
    expect(await sweepUnconfirmedUploads(w.db)).toEqual({ deleted: 2 });
    expect(w.fake.has(halfKey)).toBe(false);
    expect(w.fake.has(kept.key)).toBe(true);

    const rows = await w.files();
    const byId = (id: string) => rows.find((f) => f.id === id)!;
    expect(byId(kept.fileId).deletedAt).toBeNull();
    for (const id of [half.data.fileId, unused.data.fileId]) {
      const f = byId(id);
      expect(new Date(f.deletedAt as Date).getTime()).toBe(
        PINNED.getTime() + 25 * HOUR,
      );
      expect(f.deletedBy).toBeNull();
      expect(String(f.deleteReason).length).toBeGreaterThan(0);
    }
    // A timed rule writes audit entries too, with no member behind them.
    const deletions = (await w.audit()).filter(
      (a) => a.action === "files.delete",
    );
    expect(deletions).toHaveLength(2);
    expect(deletions.every((a) => a.actorMemberId === null)).toBe(true);

    // Running it again finds nothing more.
    expect(await sweepUnconfirmedUploads(w.db)).toEqual({ deleted: 0 });
  });
});

describe("Deleting goes through the record", () => {
  it("Confirm deleting a stored file removes the object, keeps the record marked deleted with who, when and why, and writes an audit log entry", async () => {
    const w = await world();
    const me = await w.admin();
    const actor = { memberId: me.id };
    const gone = await w.uploadAndConfirm(actor);
    const other = await w.uploadAndConfirm(actor);
    expect(w.fake.keys()).toHaveLength(2);

    w.clock.pinClock(new Date(PINNED.getTime() + 2 * HOUR));
    const res = await w.actions.deleteFile(w.db, actor, {
      fileId: gone.fileId,
      reason: "Replaced by a new photo",
    });
    expect(res.ok).toBe(true);
    await deleteQueuedObjects(w.db);

    // The object is gone from R2, and only that one.
    expect(w.fake.has(gone.key)).toBe(false);
    expect(w.fake.has(other.key)).toBe(true);
    expect(
      w.fake.log.filter((l) => l.method === "DELETE").map((l) => l.key),
    ).toEqual([gone.key]);

    // The record stays, marked deleted.
    const rows = await w.files();
    expect(rows).toHaveLength(2);
    const row = rows.find((f) => f.id === gone.fileId)!;
    expect(new Date(row.deletedAt as Date).getTime()).toBe(
      PINNED.getTime() + 2 * HOUR,
    );
    expect(row.deletedBy).toBe(me.id);
    expect(row.deleteReason).toBe("Replaced by a new photo");
    expect(row.key).toBe(gone.key);
    expect(rows.find((f) => f.id === other.fileId)!.deletedAt).toBeNull();

    // One audit entry, by this member, about this file.
    const entries = (await w.audit()).filter(
      (a) => a.action === "files.delete",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorMemberId: me.id,
      recordType: "stored_file",
      recordId: gone.fileId,
    });
    expect(String(entries[0].summary).length).toBeGreaterThan(0);

    // A deleted file has no download link, and deleting it again is refused
    // without touching R2 again.
    expect(
      await w.actions.getDownloadLink(w.db, actor, { fileId: gone.fileId }),
    ).toEqual({ ok: false, error: "not-found" });
    expect(
      await w.actions.deleteFile(w.db, actor, {
        fileId: gone.fileId,
        reason: "Again",
      }),
    ).toEqual({ ok: false, error: "not-found" });
    await deleteQueuedObjects(w.db);
    expect(w.fake.log.filter((l) => l.method === "DELETE")).toHaveLength(1);

    // A reason is required.
    expect(
      await w.actions.deleteFile(w.db, actor, {
        fileId: other.fileId,
        reason: "",
      }),
    ).toMatchObject({ ok: false, error: "invalid-input" });
    expect(w.fake.has(other.key)).toBe(true);
    expect(
      (
        await w.db
          .select()
          .from(w.s.storedFiles)
          .where(eq(w.s.storedFiles.id, other.fileId))
      )[0].deletedAt,
    ).toBeNull();
  });
});

describe("The daily check", () => {
  it("Confirm the daily check flags an object in R2 with no record for the System page and doesn't delete it", async () => {
    // The fake lists two keys a page, so the check has to read more than one.
    const w = await world({ pageSize: 2 });
    const me = await w.admin();
    const actor = { memberId: me.id };
    // Three recorded objects and two strays.
    const paged = w.fake;
    const a = await w.uploadAndConfirm(actor);
    const b = await w.uploadAndConfirm(actor);
    const c = await w.uploadAndConfirm(actor);
    paged.put("somebody/uploaded/by-hand.png", "hand");
    paged.put("zzz-left-over.webp", "old");
    expect(paged.keys()).toHaveLength(5);

    const { runDailyStorageCheck, getUnrecordedFiles } = await load(
      "@root/server/storage/check.ts",
    );
    expect(await getUnrecordedFiles(w.db)).toEqual([]);

    const result = await runDailyStorageCheck(w.db);
    const strays = ["somebody/uploaded/by-hand.png", "zzz-left-over.webp"];
    expect([...result.unrecorded].sort()).toEqual(strays);
    expect([...(await getUnrecordedFiles(w.db))].sort()).toEqual(strays);

    // Nothing was deleted, in R2 or in the table.
    expect(paged.keys()).toHaveLength(5);
    for (const f of [a, b, c]) expect(paged.has(f.key)).toBe(true);
    expect(paged.log.filter((l) => l.method === "DELETE")).toEqual([]);
    expect(await w.files()).toHaveLength(3);
  });
});

describe("The uploads bucket's CORS rules", () => {
  const readJson = (rel: string) =>
    JSON.parse(readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8"));
  type Rule = {
    AllowedOrigins: string[];
    AllowedMethods: string[];
    AllowedHeaders: string[];
    MaxAgeSeconds: number;
  };
  const SCRIPT = "scripts/storage-cors.ts";
  /** The array Cloudflare's dashboard takes for a bucket's CORS policy. */
  const rules = (): Rule[] => {
    const run = spawnSync(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT],
      {
        cwd: fileURLToPath(new URL("../../", import.meta.url)),
        encoding: "utf8",
        timeout: 60_000,
      },
    );
    expect(run.status, run.stderr).toBe(0);
    const list = JSON.parse(run.stdout);
    expect(Array.isArray(list)).toBe(true);
    expect(list).toHaveLength(1);
    expect(Object.keys(list[0]).sort()).toEqual([
      "AllowedHeaders",
      "AllowedMethods",
      "AllowedOrigins",
      "MaxAgeSeconds",
    ]);
    return list;
  };

  it("Confirm the bucket lets a browser upload from HQ's production address and no other", () => {
    const production: string =
      readJson("agency.json").environments.production_url;
    // An origin has no path or trailing slash, and browsers compare it exactly.
    const origin = new URL(production).origin;
    expect(origin).toMatch(/^https:/);
    const [rule] = rules();
    expect(rule.AllowedOrigins).toEqual([origin]);
    expect(rule.AllowedOrigins.join()).not.toContain("*");
    // Read from the settings, so a new address needs no change to the code.
    const source = readFileSync(
      new URL(`../../${SCRIPT}`, import.meta.url),
      "utf8",
    );
    expect(source).not.toContain(new URL(production).hostname);
  });

  it("Confirm the bucket allows only the upload's method and the one header the browser sets", () => {
    const [rule] = rules();
    expect(rule.AllowedMethods).toEqual(["PUT"]);
    expect(rule.AllowedHeaders.map((h) => h.toLowerCase())).toEqual([
      "content-type",
    ]);
    expect(Number.isInteger(rule.MaxAgeSeconds)).toBe(true);
    expect(rule.MaxAgeSeconds).toBeGreaterThan(0);
  });
});
