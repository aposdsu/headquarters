import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, expect, it } from "vitest";
import { discardUpload } from "@/server/actions/files.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  announcements,
  auditLog,
  blogPostVersions,
  blogPosts,
  chapterSettings,
  eventFiles,
  events,
  members,
  storedFiles,
  storeItems,
  taskSubmissions,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { resetStorage, setStorage } from "@/server/storage/client.ts";
import { holdFiles } from "@/server/storage/hold.ts";
import { sweepUnusedUploads } from "@/server/storage/sweep.ts";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";
import { createTestDb } from "../support/db.ts";
import { deleteQueuedObjects } from "../support/stored-objects.ts";

// Uploads that nothing uses: the daily sweep deletes them after a day, and a
// member leaving a form deletes their own at once. What a saved page, a saved
// draft or a setting uses is never deleted by either.

const DAY = 24 * 60 * 60 * 1000;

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
  const member = async () => {
    const [m] = await db
      .insert(members)
      .values({ firstName: "M", lastName: `${++n}`, email: `m${n}@x.test` })
      .returning();
    return { memberId: m!.id };
  };
  /** A confirmed upload, by default two days old, with its object stored. */
  const file = async (
    kind: string,
    over: Partial<typeof storedFiles.$inferInsert> = {},
  ) => {
    const key = `${kind}/${randomUUID()}`;
    fake.put(key, new Uint8Array(100), "image/webp");
    const [row] = await db
      .insert(storedFiles)
      .values({
        key,
        bucket: fake.storage.bucket,
        kind,
        size: 100,
        contentType: "image/webp",
        createdAt: new Date(now().getTime() - 2 * DAY),
        confirmedAt: new Date(now().getTime() - 2 * DAY),
        belongsToType: "event",
        belongsToId: "none",
        ...over,
      })
      .returning();
    return row!;
  };
  const event = async (description = "") => {
    const [e] = await db
      .insert(events)
      .values({
        title: "E",
        startsAt: new Date("2027-03-01T20:00:00Z"),
        endsAt: new Date("2027-03-01T21:00:00Z"),
        description,
      })
      .returning();
    return e!;
  };
  const state = async (id: string) => {
    await deleteQueuedObjects(db);
    const [row] = await db
      .select()
      .from(storedFiles)
      .where(eq(storedFiles.id, id));
    return row!;
  };
  const kept = async (f: { id: string; key: string }) => {
    const row = await state(f.id);
    expect(row.deletedAt).toBeNull();
    expect(fake.has(f.key)).toBe(true);
  };
  const gone = async (
    f: { id: string; key: string },
    reason: string | null = "Upload never used",
  ) => {
    const row = await state(f.id);
    expect(row.deletedAt).not.toBeNull();
    if (reason) expect(row.deleteReason).toBe(reason);
    expect(fake.has(f.key)).toBe(false);
  };
  return { db, fake, member, file, event, state, kept, gone };
}

const picture = (id: string) =>
  `<p>Hi</p><img data-file-id="${id}" src="x" alt="">`;

it("deletes an unused upload of each kind a day old, with an audit entry from HQ", async () => {
  const w = await world();
  const kinds = [
    "description-image",
    "announcement-image",
    "blog-image",
    "store-photo",
    "event-file",
    "task-upload",
    "logo",
  ];
  const files = [];
  for (const kind of kinds) files.push(await w.file(kind));
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: kinds.length });
  for (const f of files) await w.gone(f);
  const entries = await w.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, "files.delete"));
  expect(entries).toHaveLength(kinds.length);
  // Run again: nothing is left to delete.
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 0 });
});

it("keeps a description picture an event holds, including another event's", async () => {
  const w = await world();
  const f = await w.file("description-image");
  await w.event("<p>No picture</p>");
  await w.event(picture(f.id));
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 0 });
  await w.kept(f);
});

it("keeps an announcement's picture", async () => {
  const w = await world();
  const author = await w.member();
  const f = await w.file("announcement-image");
  await w.db.insert(announcements).values({
    postedBy: author.memberId,
    text: "Hello",
    imageFileId: f.id,
    audience: { kind: "everyone" },
  });
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 0 });
  await w.kept(f);
});

it("keeps a blog image used as a cover, a sharing image, in a published body, or in a draft", async () => {
  const w = await world();
  const author = await w.member();
  const cover = await w.file("blog-image");
  const sharing = await w.file("blog-image");
  const inBody = await w.file("blog-image");
  const inDraft = await w.file("blog-image");
  await w.db.insert(blogPosts).values([
    {
      authorMemberId: author.memberId,
      coverFileId: cover.id,
      sharingImageFileId: sharing.id,
    },
    {
      authorMemberId: author.memberId,
      state: "published",
      slug: "a-post",
      publishedAt: new Date(now().getTime() - DAY),
      body: picture(inBody.id),
    },
    {
      authorMemberId: author.memberId,
      state: "draft",
      body: picture(inDraft.id),
    },
  ]);
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 0 });
  for (const f of [cover, sharing, inBody, inDraft]) await w.kept(f);
});

it("keeps an image only a published post's pending edit uses", async () => {
  const w = await world();
  const author = await w.member();
  const inEdit = await w.file("blog-image");
  const coverInEdit = await w.file("blog-image");
  const unused = await w.file("blog-image");
  await w.db.insert(blogPosts).values({
    authorMemberId: author.memberId,
    state: "published",
    slug: "live-post",
    publishedAt: new Date(now().getTime() - DAY),
    pendingEdit: {
      title: "Edited",
      coverFileId: coverInEdit.id,
      coverDescription: "",
      categoryIds: [],
      tags: [],
      body: picture(inEdit.id),
      excerpt: "",
      readers: "members",
      slug: null,
      metaDescription: null,
      sharingImageFileId: null,
    },
  });
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 1 });
  await w.kept(inEdit);
  await w.kept(coverInEdit);
  await w.gone(unused);
});

it("keeps a store item's photo, an event's file and a task form's upload", async () => {
  const w = await world();
  const member = await w.member();
  const photo = await w.file("store-photo");
  await w.db
    .insert(storeItems)
    .values({ id: randomUUID(), name: "Shirt", photoFileId: photo.id });

  const ev = await w.event();
  const doc = await w.file("event-file", { belongsToId: ev.id });
  await w.db
    .insert(eventFiles)
    .values({ eventId: ev.id, storedFileId: doc.id, name: "Doc.pdf" });

  const upload = await w.file("task-upload");
  const [term] = await w.db
    .insert(terms)
    .values({ name: "T", startsOn: "2027-01-01", endsOn: "2027-12-31" })
    .returning();
  const [task] = await w.db
    .insert(tasks)
    .values({
      title: "Form",
      termId: term!.id,
      dueOn: "2027-06-01",
      how: "form",
    })
    .returning();
  await w.db.insert(taskSubmissions).values({
    taskId: task!.id,
    memberId: member.memberId,
    answers: { q1: { fileId: upload.id, name: "receipt.png" } },
  });

  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 0 });
  for (const f of [photo, doc, upload]) await w.kept(f);
});

it("keeps the logo the settings name, and deletes an old one they no longer name", async () => {
  const w = await world();
  const current = await w.file("logo");
  const old = await w.file("logo");
  await w.db
    .insert(chapterSettings)
    .values({ name: "logoFileKey", value: current.key });
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 1 });
  await w.kept(current);
  await w.gone(old);
});

it("keeps a referenced file that is more than a day old, and deletes only the unreferenced one beside it", async () => {
  const w = await world();
  const used = await w.file("description-image", {
    createdAt: new Date(now().getTime() - 400 * DAY),
  });
  const unused = await w.file("description-image");
  await w.event(picture(used.id));
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 1 });
  await w.kept(used);
  await w.gone(unused);
});

it("never touches the kinds the system or the member's own save keeps, a file under a day old, or one already deleted or unconfirmed", async () => {
  const w = await world();
  const never = [];
  for (const kind of [
    "profile-photo",
    "check-in-photo",
    "file-thumbnail",
    "blog-public",
    "link-picture",
  ]) {
    never.push(await w.file(kind));
  }
  const fresh = await w.file("description-image", {
    createdAt: new Date(now().getTime() - DAY + 60_000),
  });
  const unconfirmed = await w.file("blog-image", { confirmedAt: null });
  const deletedAt = new Date(now().getTime() - DAY);
  const deleted = await w.file("store-photo", {
    deletedAt,
    deletedBy: null,
    deleteReason: "Removed",
  });
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 0 });
  for (const f of [...never, fresh, unconfirmed]) await w.kept(f);
  expect((await w.state(deleted.id)).deleteReason).toBe("Removed");
  expect(
    await w.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "files.delete"))),
  ).toHaveLength(0);
});

it("lets a member discard their own unused upload at once, confirmed or not", async () => {
  const w = await world();
  const me = await w.member();
  const confirmed = await w.file("description-image", {
    uploadedBy: me.memberId,
    createdAt: new Date(now().getTime() - 60_000),
  });
  const unfinished = await w.file("announcement-image", {
    uploadedBy: me.memberId,
    createdAt: new Date(now().getTime() - 60_000),
    confirmedAt: null,
  });
  for (const f of [confirmed, unfinished]) {
    expect(await discardUpload(w.db, me, { fileId: f.id })).toMatchObject({
      ok: true,
      data: { deleted: true },
    });
    await w.gone(f, null);
  }
});

it("discards nothing a saved record or draft uses, and still answers that it worked", async () => {
  const w = await world();
  const me = await w.member();
  const young = new Date(now().getTime() - 60_000);
  const inEvent = await w.file("description-image", {
    uploadedBy: me.memberId,
    createdAt: young,
  });
  await w.event(picture(inEvent.id));
  const inDraft = await w.file("blog-image", {
    uploadedBy: me.memberId,
    createdAt: young,
  });
  await w.db
    .insert(blogPosts)
    .values({ authorMemberId: me.memberId, body: picture(inDraft.id) });
  const photo = await w.file("store-photo", {
    uploadedBy: me.memberId,
    createdAt: young,
  });
  await w.db
    .insert(storeItems)
    .values({ id: randomUUID(), name: "Hat", photoFileId: photo.id });
  for (const f of [inEvent, inDraft, photo]) {
    expect(await discardUpload(w.db, me, { fileId: f.id })).toMatchObject({
      ok: true,
      data: { deleted: false },
    });
    await w.kept(f);
  }
});

it("never lets a member discard another member's upload", async () => {
  const w = await world();
  const [me, other] = [await w.member(), await w.member()];
  const theirs = await w.file("description-image", {
    uploadedBy: other.memberId,
    createdAt: new Date(now().getTime() - 60_000),
  });
  expect(await discardUpload(w.db, me, { fileId: theirs.id })).toEqual({
    ok: false,
    error: "not-found",
  });
  await w.kept(theirs);
});

it("keeps an image only an earlier saved version of a post holds, so restoring it brings it back", async () => {
  const w = await world();
  const author = await w.member();
  const oldCover = await w.file("blog-image");
  const newCover = await w.file("blog-image");
  const unused = await w.file("blog-image");
  const [post] = await w.db
    .insert(blogPosts)
    .values({
      authorMemberId: author.memberId,
      state: "draft",
      coverFileId: newCover.id,
    })
    .returning();
  await w.db.insert(blogPostVersions).values({
    postId: post!.id,
    savedByMemberId: author.memberId,
    fields: {
      title: "Earlier",
      coverFileId: oldCover.id,
      coverDescription: "",
      categoryIds: [],
      tags: [],
      body: "",
      excerpt: "",
      readers: "members",
      slug: null,
      metaDescription: null,
      sharingImageFileId: null,
    },
  });
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 1 });
  await w.kept(oldCover);
  await w.kept(newCover);
  await w.gone(unused);
});

it("holds the live files a save is about to use, and not one the sweep already deleted", async () => {
  const w = await world();
  const live = await w.file("description-image");
  const unused = await w.file("description-image");
  // A save that reaches the file after the sweep finds it gone.
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 2 });
  const later = await w.file("description-image", { createdAt: now() });
  await w.db.transaction(async (tx) => {
    expect(await holdFiles(tx, [live.id, unused.id, later.id])).toEqual(
      new Set([later.id]),
    );
  });
  // Used before the sweep, the file is kept, and a save finds it.
  const used = await w.file("description-image");
  await w.event(picture(used.id));
  expect(await sweepUnusedUploads(w.db)).toEqual({ deleted: 0 });
  await w.db.transaction(async (tx) => {
    expect(await holdFiles(tx, [used.id])).toEqual(new Set([used.id]));
  });
});
