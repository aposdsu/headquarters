// The app's name, typed whole, as chapter settings read it, and the system
// admin's Name and logo save, which changes the same values as General.

import { afterEach, beforeEach, expect, it } from "vitest";
import { saveNameAndLogo } from "@/server/actions/name-and-logo.ts";
import { appName, getChapterSettings } from "@/server/chapter-settings.ts";
import { auditLog, chapterSettings, storedFiles } from "@/server/db/schema.ts";
import {
  putObject,
  resetStorage,
  setStorage,
} from "@/server/storage/client.ts";
import { listStoredFiles } from "@/server/storage/listing.ts";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";
import { solidPng } from "../acceptance/test-files.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  setStorage(createFakeR2().storage);
  t = await createTestDb();
});
afterEach(async () => {
  resetStorage();
  await t.close();
});

const by = { by: "morgan@example.test" };

it("names a new copy Chapter App", async () => {
  expect(appName(await getChapterSettings(t.db))).toBe("Chapter App");
});

it("reads a chapter's name saved before the whole name was typed as that name and App", async () => {
  await t.db.insert(chapterSettings).values({ name: "name", value: "APO" });
  expect(appName(await getChapterSettings(t.db))).toBe("APO App");
});

it("uses the whole name once it's saved, adding nothing", async () => {
  await t.db.insert(chapterSettings).values([
    { name: "name", value: "APO" },
    { name: "appName", value: "Quill Society" },
  ]);
  expect(appName(await getChapterSettings(t.db))).toBe("Quill Society");
});

it("saves the name and color for the system admin, and logs what changed but not the values", async () => {
  const result = await saveNameAndLogo(
    t.db,
    { appName: " Quill Society ", color: "#aa3311", systemAdminId: "sa-1" },
    by,
  );
  expect(result).toMatchObject({ ok: true });
  expect(await getChapterSettings(t.db)).toMatchObject({
    appName: "Quill Society",
    color: "#AA3311",
  });
  const [entry] = await t.db.select().from(auditLog);
  expect(entry).toMatchObject({
    summary: "Changed the chapter's app name, color",
    actorKind: "system-admin",
    actorMemberId: null,
  });
  expect(entry!.summary).not.toContain("Quill");
});

it("logs nothing when nothing changed", async () => {
  const same = { appName: "Chapter App", color: "#1F2328" };
  expect(
    await saveNameAndLogo(t.db, { ...same, systemAdminId: "sa-1" }, by),
  ).toMatchObject({ ok: true });
  expect(await t.db.select().from(auditLog)).toEqual([]);
});

it("refuses an empty name, a long one and a wrong color, saving nothing", async () => {
  for (const [input, field] of [
    [{ appName: " ", color: "#003087" }, "appName"],
    [{ appName: "x".repeat(25), color: "#003087" }, "appName"],
    [{ appName: "Quill", color: "blue" }, "color"],
  ] as const) {
    const result = await saveNameAndLogo(
      t.db,
      { ...input, systemAdminId: "sa-1" },
      by,
    );
    expect(result).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { [field]: [expect.any(String)] },
    });
  }
  expect(await t.db.select().from(chapterSettings)).toEqual([]);
});

// A real 512px logo in storage, so a refusal can only be about who owns it.
const LOGO = solidPng(512, 512);

it("won't save another system admin's upload, or a member's, as the logo", async () => {
  const { bucket } = await putObject("logo/theirs", LOGO, "image/png");
  await putObject("logo/a-members", LOGO, "image/png");
  const [theirs, members] = await t.db
    .insert(storedFiles)
    .values([
      {
        key: "logo/theirs",
        bucket,
        kind: "logo",
        size: LOGO.length,
        contentType: "image/png",
        belongsToType: "system-admin",
        belongsToId: "sa-2",
      },
      {
        key: "logo/a-members",
        bucket,
        kind: "logo",
        size: LOGO.length,
        contentType: "image/png",
        belongsToType: "chapter-settings",
        belongsToId: "sa-1",
      },
    ])
    .returning();
  for (const file of [theirs!, members!]) {
    const result = await saveNameAndLogo(
      t.db,
      {
        appName: "Quill Society",
        color: "#003087",
        logoFileId: file.id,
        systemAdminId: "sa-1",
      },
      by,
    );
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: {
        fileId: ["The logo didn't upload correctly. Upload it again."],
      },
    });
  }
  // One save, so the refused logo left the name as it was.
  expect((await getChapterSettings(t.db)).appName).toBe("Chapter App");
});

it("removes the logo, so the letter mark shows again", async () => {
  await t.db
    .insert(chapterSettings)
    .values({ name: "logoFileKey", value: "logo/old" });
  const result = await saveNameAndLogo(
    t.db,
    {
      appName: "Chapter App",
      color: "#1F2328",
      logoFileId: null,
      systemAdminId: "sa-1",
    },
    by,
  );
  expect(result).toMatchObject({ ok: true });
  expect((await getChapterSettings(t.db)).logoFileKey).toBeNull();
  const [entry] = await t.db.select().from(auditLog);
  expect(entry!.summary).toBe("Changed the chapter's logo");
});

it("lists a logo a system admin uploaded as the logo in use, so Stored files won't delete it", async () => {
  const [file] = await t.db
    .insert(storedFiles)
    .values({
      key: "logo/from-a-system-admin",
      bucket: "made-up",
      kind: "logo",
      size: 10,
      contentType: "image/png",
      belongsToType: "system-admin",
      belongsToId: "sa-1",
      confirmedAt: new Date(),
    })
    .returning();
  await t.db
    .insert(chapterSettings)
    .values({ name: "logoFileKey", value: file!.key });
  const { files } = await listStoredFiles(t.db);
  expect(files.find((f) => f.id === file!.id)).toMatchObject({
    status: "in-use",
    locked: "logo",
    belongsTo: { label: "Name and logo" },
  });
});
