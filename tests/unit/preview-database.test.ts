import { describe, expect, it } from "vitest";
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

  it("keeps this preview's own even when its pull request isn't listed", () => {
    expect(finishedPreviewDatabases(names, "41", preview)).not.toContain(
      "preview_12",
    );
  });

  it("names none when the open pull requests couldn't be read", () => {
    expect(finishedPreviewDatabases(names, "", preview)).toEqual([]);
  });
});
