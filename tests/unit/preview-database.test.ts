import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it } from "vitest";
import { wipePreviewDatabase } from "../../scripts/preview-database.ts";
import {
  databaseAddress,
  finishedPreviewDatabases,
  previewDatabase,
} from "@/server/db/address.ts";

const SHARED =
  "postgresql://owner:p%40ss@ep-made-up-pooler.example.test/neondb?sslmode=require&channel_binding=require";
const preview = { VERCEL_ENV: "preview", PREVIEW_DATABASE: "preview_12" };

describe("which database the app uses", () => {
  it("gives a pull request's preview its own, and keeps the rest of the address", () => {
    expect(databaseAddress(SHARED, preview)).toBe(
      SHARED.replace("/neondb?", "/preview_12?"),
    );
  });

  it.each([
    ["the live site", { ...preview, VERCEL_ENV: "production" }],
    ["a developer's computer", { PREVIEW_DATABASE: "preview_12" }],
    ["a preview with no name set", { VERCEL_ENV: "preview" }],
  ])("leaves the address alone on %s", (_, env) => {
    expect(databaseAddress(SHARED, env)).toBe(SHARED);
    expect(previewDatabase(env)).toBeNull();
  });

  it.each(["neondb", "preview_", "preview_12; DROP DATABASE neondb", "x_12"])(
    "refuses %s as a preview's database",
    (name) => {
      expect(() =>
        databaseAddress(SHARED, { ...preview, PREVIEW_DATABASE: name }),
      ).toThrow("a preview's database is named preview_");
    },
  );
});

describe("which previews' databases are finished with", () => {
  const names = ["neondb", "postgres", "preview_3", "preview_12", "preview_40"];

  it("names the closed pull requests' only, never any other database", () => {
    expect(finishedPreviewDatabases(names, "40,41", preview)).toEqual([
      "preview_3",
    ]);
  });

  it("keeps one opened after the list was made", () => {
    expect(
      finishedPreviewDatabases([...names, "preview_42"], "40,41", preview),
    ).not.toContain("preview_42");
  });

  it("keeps this preview's own even when its pull request isn't listed", () => {
    expect(finishedPreviewDatabases(names, "41", preview)).not.toContain(
      "preview_12",
    );
  });

  it("names none when the open pull requests couldn't be read", () => {
    expect(finishedPreviewDatabases(names, "", preview)).toEqual([]);
  });
});

describe("wiping a preview's database", () => {
  async function databaseWithAMember() {
    const client = new PGlite();
    await client.exec(
      "create table members (name text); insert into members values ('Avery')",
    );
    const tables = async () =>
      (
        await client.query(
          "select tablename from pg_tables where schemaname = 'public'",
        )
      ).rows.length;
    return { db: drizzle({ client }), tables };
  }

  it("refuses any database that isn't the preview's own, and leaves it as it was", async () => {
    const { db, tables } = await databaseWithAMember();
    await expect(wipePreviewDatabase(db, "preview_12")).rejects.toThrow(
      "Only a preview's own database is wiped",
    );
    expect(await tables()).toBe(1);
  });

  it("empties the preview's own", async () => {
    const { db, tables } = await databaseWithAMember();
    // PGlite's one database is called postgres.
    await wipePreviewDatabase(db, "postgres");
    expect(await tables()).toBe(0);
  });
});
