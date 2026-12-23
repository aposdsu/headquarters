import { afterEach, beforeEach, expect, it } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { members, sharedFileFolders, sharedFiles } from "@/server/db/schema.ts";
import { checkLink } from "@/server/shared-files/check.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  pinClock(new Date("2027-03-12T20:00:00Z"));
  t = await createTestDb();
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

it("says which folder a file already added is in, and where its preview opens", async () => {
  const [priya] = await t.db
    .insert(members)
    .values({ firstName: "Priya", lastName: "Raman", email: "p@example.test" })
    .returning();
  const [folder] = await t.db
    .insert(sharedFileFolders)
    .values({ name: "Rush week", slug: "rush-week" })
    .returning();
  const add = (slug: string, folderId: string | null) =>
    t.db.insert(sharedFiles).values({
      key: `https://news.example/${slug}`,
      url: `https://news.example/${slug}`,
      name: slug,
      title: slug,
      kind: "page",
      site: "news.example",
      addedByMemberId: priya!.id,
      slug,
      folderId,
    });
  await add("schedule", folder!.id);
  await add("flyer", null);
  const check = (slug: string) =>
    checkLink(t.db, priya!.id, { url: `https://news.example/${slug}` });
  const added = {
    status: "already-added",
    addedBy: "Priya Raman",
    addedOn: "Mar 12",
  };

  expect(await check("schedule")).toEqual({
    ...added,
    folder: "Rush week",
    href: "/files/manage/rush-week?file=schedule",
  });
  expect(await check("flyer")).toEqual({
    ...added,
    folder: null,
    href: "/files/manage?file=flyer",
  });
});
