import { describe, expect, it } from "vitest";
import { driveFileId } from "@/server/shared-files/drive";
import { kindOfMimeType, kindOfPath } from "@/server/shared-files/kinds";

const ID = "1abcdefghijklmnopqrstuvwxyz012345";

describe("driveFileId", () => {
  it("reads the id from the addresses Drive and Docs give", () => {
    for (const link of [
      `https://drive.google.com/file/d/${ID}/view?usp=sharing`,
      `https://drive.google.com/open?id=${ID}`,
      `https://drive.google.com/uc?id=${ID}&export=download`,
      `https://docs.google.com/document/d/${ID}/edit`,
      `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`,
      `https://docs.google.com/presentation/d/${ID}/edit?usp=drive_web`,
    ]) {
      expect(driveFileId(new URL(link)), link).toBe(ID);
    }
  });

  it("is null for other sites and for Drive addresses that name no file", () => {
    for (const link of [
      `https://example.com/file/d/${ID}/view`,
      "https://drive.google.com/drive/folders/abc",
      "https://drive.google.com/",
      "https://docs.google.com/forms/d/e/abc/viewform",
    ]) {
      expect(driveFileId(new URL(link)), link).toBeNull();
    }
  });
});

describe("kinds", () => {
  it("names a file's kind from its MIME type", () => {
    expect(kindOfMimeType("application/pdf")).toBe("pdf");
    expect(kindOfMimeType("image/png")).toBe("image");
    expect(kindOfMimeType("application/vnd.google-apps.document")).toBe("doc");
    expect(kindOfMimeType("application/vnd.google-apps.spreadsheet")).toBe(
      "sheet",
    );
    expect(kindOfMimeType("application/vnd.google-apps.presentation")).toBe(
      "slides",
    );
    expect(kindOfMimeType("text/html")).toBe("page");
    expect(kindOfMimeType("application/zip")).toBeNull();
  });

  it("names a file's kind from the end of its path", () => {
    expect(kindOfPath("/a/Pledge%20handbook.PDF")).toBe("pdf");
    expect(kindOfPath("/flyer.jpeg")).toBe("image");
    expect(kindOfPath("/schedule.xlsx")).toBe("file");
    expect(kindOfPath("/article")).toBeNull();
  });
});
